// ── IPC: Downloads ────────────────────────────────────────────────────────────
// Manages the download queue, spawns the downloader binary, tracks progress,
// and handles all download-related IPC handlers.

const { ipcMain, shell, webContents, session } = require("electron");
const { findAttachedCaptureGuest } = require("./ownedCaptureGuest");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const filesystemIpc = require("../ipc/filesystemIpc");
const { safeFileName, safeSourceLabel, publicDownload, qualityFormat, buildTargetDirectory } = require("./paths");
const {
  buildSafeTransferHeaders,
  createHlsProxy,
  getPlayerUserAgent,
} = require("./hlsProxy");
const { createDashProxy } = require("./dashProxy");
const downloadStore = require("./store");
const { cleanupDownloadTask } = require("./taskCleanup");
const { preflightCandidate } = require("./preflight");
const { YT_DLP_RETRY_ARGS } = require("./retryPolicy");
const { exportSessionCookies } = require("./requestContext");
const { downloadSubtitleFile } = require("./subtitleAsset");
const {
  beginCaptureSession,
  candidateOwnedByTransfer,
  listCandidates,
  clearCandidates,
  endCaptureSession,
  resolveCaptureSession,
  resolveCandidate,
  snapshotCandidateRequestContext,
} = require("./streamCandidates");

// ── Download store ────────────────────────────────────────────────────────────

let downloads = [];

const activeProcs = new Map();
const { createDownloadWorkerGate } = require("./downloadWorkerGate");
const downloadWorkerGate = createDownloadWorkerGate();


const toolManager = require("./tools");
const { killProcessTree, trackProcess } = require("./processRunner");


let _getMainWindow = () => null;


function sendProgress(update) {
  const mw = _getMainWindow();
  if (mw && !mw.isDestroyed()) {
    mw.webContents.send("download-progress", update);
  }
}

const processContext = {
  activeProcs,
  get downloads() { return downloads; },
  killProcessTree,
  saveDownloads,
  sendProgress,
};



function loadDownloads() {
  try {
    downloads = downloadStore.normalize(downloadStore.load());
    saveDownloads();
  } catch {
    downloads = [];
  }
}

function saveDownloads() {
  downloadStore.save(downloads);
}

function cleanupTempFiles(downloadPath, outputStem) {
  downloadStore.cleanupTempFiles(downloadPath, outputStem);
}

function killAllDownloads() {
  for (const [id, proc] of activeProcs.entries()) {
    try {
      killProcessTree(proc);
    } catch {}
    try {
      proc.__orionCleanup?.();
    } catch {}
    const idx = downloads.findIndex((d) => d.id === id);
    if (idx !== -1) {
      downloads[idx].status = "paused";
      downloads[idx].lastMessage = "Interrupted when Orion closed";
    }
    activeProcs.delete(id);
  }
  // Keep .part/.ytdl files on app exit so interrupted downloads can resume.
  // Explicit cancel/remove actions still clean task-owned temporary files.
  saveDownloads();
}

function pauseDownload(id, message = "Paused") {
  try {
    const proc = activeProcs.get(id);
    downloadWorkerGate.pause(id, proc);
    if (proc) {
      killProcessTree(proc);
      try {
        proc.__orionCleanup?.();
      } catch {}
      activeProcs.delete(id);
    }
    const idx = downloads.findIndex((d) => d.id === id);
    if (idx !== -1) {
      const entry = downloads[idx];
      entry.status = "paused";
      entry.lastMessage = message;
      if (entry.cookiePath) {
        try {
          if (fs.existsSync(entry.cookiePath)) fs.unlinkSync(entry.cookiePath);
        } catch {}
        entry.cookiePath = null;
      }
      sendProgress({ id, status: "paused", lastMessage: message });
      saveDownloads();
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function pauseAllDownloads(message = "Paused from the system tray") {
  const pausable = downloads.filter((entry) =>
    ["queued", "preflighting", "downloading", "processing"].includes(entry.status),
  );
  for (const entry of pausable) pauseDownload(entry.id, message);
  return { ok: true, count: pausable.length };
}


function register(getMainWindow, { resetSettingsData } = {}) {
  _getMainWindow = getMainWindow;
  toolManager.configure(getMainWindow);

  ipcMain.handle("get-downloader-status", () => toolManager.getStatus());
  ipcMain.handle("downloads:begin-capture", (event, details = {}) => {
    const webContentsId = details.webContentsId ?? findAttachedCaptureGuest({
      sender: event.sender, mainWindow: _getMainWindow?.(),
      contents: webContents.getAllWebContents(), playerSession: session.fromPartition("persist:player"),
    });
    return beginCaptureSession({ ...details, webContentsId });
  });
  ipcMain.handle("downloads:end-capture", (_, sessionId) => ({
    ok: endCaptureSession(sessionId),
  }));
  ipcMain.handle("downloads:list-candidates", (_, details = {}) => listCandidates(details));
  ipcMain.handle("downloads:clear-candidates", (_, details = {}) => {
    clearCandidates(details);
    return { ok: true };
  });
  ipcMain.handle("downloads:preflight", (_, { candidateId } = {}) =>
    preflightCandidate(candidateId),
  );
  ipcMain.handle("install-downloader-tools", () => toolManager.install());
  ipcMain.handle("open-downloader-tools-folder", async () => {
    try {
      fs.mkdirSync(toolManager.getToolDir(), { recursive: true });
      await shell.openPath(toolManager.getToolDir());
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("check-downloader", (_, folderPath) =>
    folderPath ? toolManager.checkHelper(folderPath) : toolManager.getStatus(),
  );
  ipcMain.handle("check-helper-downloader", (_, folderPath) =>
    toolManager.checkHelper(folderPath),
  );


  async function resumeDownloadTask(id, options = {}) {
    try {
      return await downloadWorkerGate.resume(id, async (isCancelled) => {
        await downloadWorkerGate.waitForStop(id);
        if (isCancelled()) return { ok: false, error: "Resume was cancelled." };
        if (activeProcs.has(id)) return { ok: true };
        return launchResumeDownloadTask(id, options, isCancelled);
      });
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  async function launchResumeDownloadTask(id, { automatic = false } = {}, isCancelled = () => false) {
    try {
      const status = await toolManager.getStatus();
      if (isCancelled()) return { ok: false, error: "Resume was cancelled." };
      if (!status.exists) {
        return {
          ok: false,
          error: "yt-dlp and ffmpeg are not ready. Install downloader tools, then retry.",
          status,
        };
      }
      const idx = downloads.findIndex((d) => d.id === id);
      if (idx === -1) return { ok: false, error: "Download not found" };

      const entry = downloads[idx];
      entry.status = "downloading";
      entry.lastMessage = automatic
        ? "Finalizing stream… rechecking completed fragments."
        : "Resuming…";
      sendProgress({
        id,
        status: "downloading",
        lastMessage: entry.lastMessage,
        finalizationRecoveryCount: Number(entry.finalizationRecoveryCount) || 0,
      });

      if (!entry.logPath) {
        entry.logPath = path.join(os.tmpdir(), `orion_dl_${id}.log`);
      }
      try {
        fs.appendFileSync(
          entry.logPath,
          `\n${"─".repeat(60)}\n${automatic ? "Automatic finalization recovery" : "Resumed"}: ${new Date().toISOString()}\nSource: ${safeSourceLabel(entry.m3u8Url)}\n${"─".repeat(60)}\n`,
          "utf8",
        );
      } catch {}

      let cookiePath = null;
      if (entry.m3u8Url && entry.m3u8Url.startsWith("http")) {
        try {
          cookiePath = path.join(os.tmpdir(), `orion_cookies_${id}.txt`);
          const ok = await exportSessionCookies(entry.m3u8Url, cookiePath);
          if (!ok) cookiePath = null;
        } catch {
          cookiePath = null;
        }
      }
      entry.cookiePath = cookiePath;
      const userAgent = getPlayerUserAgent();
      const outputTemplate = path.join(
        entry.downloadPath,
        `${entry.outputStem || safeFileName(entry.name)}.%(ext)s`,
      );

      let hlsProxy = null;
      let downloadUrl = entry.m3u8Url;
      if (
        (entry.sourceKind === "dash" || ((entry.sourceKind || "hls") === "hls" && entry.strategy === "electron-session-proxy")) &&
        entry.m3u8Url &&
        /^https?:\/\//i.test(entry.m3u8Url)
      ) {
        try {
          hlsProxy = await (entry.sourceKind === "dash" ? createDashProxy : createHlsProxy)(entry.m3u8Url, entry.m3u8Context);
          downloadUrl = hlsProxy.url;
          try {
            fs.appendFileSync(entry.logPath, `Using scoped ${entry.sourceKind === "dash" ? "DASH" : "HLS"} playback-session transport; track boundary corrections=${hlsProxy.trackBoundaryCorrections || 0}; timing proof=${JSON.stringify(hlsProxy.trackTimingProof || [])}\n`, "utf8");
          } catch {}
        } catch (proxyError) {
          if (entry.sourceKind === "dash") {
            entry.status = "failed";
            entry.lastMessage = "The selected source could not resume its download session. Retry this source.";
            if (cookiePath) { try { fs.unlinkSync(cookiePath); } catch {} }
            entry.cookiePath = null; saveDownloads();
            sendProgress({ id, status: "failed", lastMessage: entry.lastMessage });
            throw new Error(entry.lastMessage);
          }
          try {
            fs.appendFileSync(
              entry.logPath,
              `Local HLS proxy unavailable: ${proxyError.message}\n`,
              "utf8",
            );
          } catch {}
        }
      }

      const downloadHeaders = buildSafeTransferHeaders(entry.m3u8Context, userAgent);
      const args = [
        "--newline",
        "--no-playlist",
        "--continue",
        ...YT_DLP_RETRY_ARGS,
        "--concurrent-fragments",
        String(entry.fragmentConcurrency || 6),
        "--ffmpeg-location",
        path.dirname(status.ffmpeg.path),
        "--merge-output-format",
        "mp4",
        "-f",
        qualityFormat(entry.qualityPreset || "best"),
      ];

      if (cookiePath) args.push("--cookies", cookiePath);
      if (userAgent) args.push("--user-agent", userAgent);
      for (const [header, value] of downloadHeaders) {
        if (header.toLowerCase() === "user-agent") continue;
        args.push("--add-headers", `${header}:${value}`);
      }
      args.push("-o", outputTemplate, downloadUrl);

      const env = { ...process.env };
      const ffmpegDir = path.dirname(status.ffmpeg.path);
      const pathKey = process.platform === "win32" ? "Path" : "PATH";
      env[pathKey] = `${ffmpegDir}${path.delimiter}${env[pathKey] || ""}`;

      if (isCancelled() || !downloads.some(item => item.id === id)) {
        try { hlsProxy?.close(); } catch {}
        if (cookiePath) {
          try { if (fs.existsSync(cookiePath)) fs.unlinkSync(cookiePath); } catch {}
        }
        entry.cookiePath = null;
        return { ok: false, error: "Resume was cancelled." };
      }

      const proc = spawn(status.ytDlp.path, args, {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env,
      });
      proc.__orionCleanup = () => hlsProxy?.close();
      activeProcs.set(id, proc);

      trackProcess(
        processContext,
        id,
        proc,
        entry.name,
        entry.downloadPath,
        entry.logPath,
        cookiePath,
        proc.__orionCleanup,
        {
          ffmpegPath: status.ffmpeg?.path || null,
          recoverTerminalStall: () => resumeDownloadTask(id, { automatic: true }),
        },
      );
      saveDownloads();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  ipcMain.handle(
    "run-download",
    async (
      _,
      {
        candidateId,
        captureSessionId,
        m3u8Url,
        m3u8Context,
        name,
        downloadPath,
        mediaId,
        mediaType,
        season,
        episode,
        posterPath,
        tmdbId,
        subtitles,
        expectedDurationSeconds,
        expectedDurationConfidence = "exact",
        downloaderEngine = "auto",
        helperToken,
        qualityPreset = "best",
        concurrency = 2,
        fragmentConcurrency = 6,
        downloadStrategy = "auto",
      },
    ) => {
      try {
        const capturedCandidate = candidateId ? resolveCandidate(candidateId) : null;
        if (!capturedCandidate) {
          return { ok: false, code: "candidate_expired", error: "The captured stream is no longer available. Resolve this download again." };
        }
        const capture = captureSessionId ? resolveCaptureSession(captureSessionId) : null;
        if (!candidateOwnedByTransfer(capturedCandidate, capture, { captureSessionId, mediaId, mediaType, season, episode })) {
          return { ok: false, code: "capture_mismatch", error: "This stream belongs to another source or title. Resolve the download again." };
        }
        const resolvedM3u8Url = capturedCandidate.url;
        const preflight = await preflightCandidate(candidateId);
        if (!preflight?.ok) {
          return {
            ok: false, code: preflight?.code || "preflight_failed",
            error: preflight?.error || "The selected stream is not downloadable.",
            diagnostic: preflight?.diagnostic || null,
          };
        }
        // The renderer may close its temporary WebView immediately after Start.
        // Retain only this verified candidate's same-session child requests in
        // memory for the active proxy; never serialize the snapshot to disk.
        const resolvedM3u8Context = snapshotCandidateRequestContext(capturedCandidate);
        const sourceKind = capturedCandidate?.kind || preflight.kind || resolvedM3u8Context?.kind || "hls";
        const resolvedStrategy = preflight.strategy || (sourceKind === "hls" ? "hls-proxy" : "direct");
        const helperPath = helperToken ? toolManager.getTrustedBinaryPath(helperToken) : null;
        const directStatus = await toolManager.getStatus();
        const useHelper =
          downloaderEngine === "ext-helper" ||
          (downloaderEngine === "auto" && !directStatus.exists && !!helperPath);
        if (useHelper && !helperPath) {
          return {
            ok: false,
            error: "External helper is not ready. Choose the helper folder, then retry.",
          };
        }
        if (!useHelper && !directStatus.exists) {
          return {
            ok: false,
            error:
              "yt-dlp and ffmpeg are not ready. Install downloader tools from the download dialog or Settings, then retry.",
            status: directStatus,
          };
        }
        const id = crypto.randomUUID();
        const logPath = path.join(os.tmpdir(), `orion_dl_${id}.log`);

        if (!downloadPath) return { ok: false, error: "Choose a download folder first." };
        const targetDir = buildTargetDirectory(downloadPath, mediaType, name, season);
        if (!fs.existsSync(targetDir)) {
          fs.mkdirSync(targetDir, { recursive: true });
        }

        let cookiePath = null;
        if (resolvedM3u8Url && resolvedM3u8Url.startsWith("http")) {
          try {
            cookiePath = path.join(os.tmpdir(), `orion_cookies_${id}.txt`);
            const ok = await exportSessionCookies(resolvedM3u8Url, cookiePath);
            if (!ok) {
              cookiePath = null;
            }
          } catch {
            cookiePath = null;
          }
        }
        const userAgent = getPlayerUserAgent();

        const entry = {
          id,
          schemaVersion: 4,
          name,
          candidateId: candidateId || null,
          m3u8Url: resolvedM3u8Url,
          m3u8Context: resolvedM3u8Context || null,
          downloadPath: targetDir,
          filePath: null,
          status: "downloading",
          progress: 0,
          speed: "",
          size: "",
          downloadedBytes: 0,
          totalBytes: 0,
          etaSeconds: null,
          retryCount: 0,
          totalFragments: 0,
          completedFragments: 0,
          lastMessage: "Starting…",
          startedAt: Date.now(),
          updatedAt: Date.now(),
          completedAt: null,
          mediaId: mediaId || null,
          mediaType: mediaType || null,
          season: season || null,
          episode: episode || null,
          posterPath: posterPath || null,
          tmdbId: tmdbId || mediaId || null,
          subtitles: Array.isArray(subtitles) ? subtitles : [],
          subtitlePaths: [],
          expectedDurationSeconds: Number(expectedDurationSeconds) > 0 ? Number(expectedDurationSeconds) : null,
          expectedDurationConfidence: expectedDurationConfidence === "approximate" ? "approximate" : "exact",
          sourceKind,
          outputStem: safeFileName(`${name} [orion-${id.slice(0, 8)}]`),
          verification: null,
          finalizationRecoveryCount: 0,
          logPath,
          cookiePath,
          downloaderEngine: useHelper ? "ext-helper" : "yt-dlp",
          strategy: useHelper
            ? "external-helper"
            : ["hls-proxy", "dash-proxy"].includes(resolvedStrategy)
              ? "electron-session-proxy"
              : "direct-captured-context",
          qualityPreset,
          fragmentConcurrency: Math.max(1, Math.min(12, Number(fragmentConcurrency) || 6)),
          sourceHost: capturedCandidate ? new URL(capturedCandidate.url).host : "",
          sourceId: capturedCandidate.sourceId || null,
        };

        try {
          fs.writeFileSync(
            logPath,
            `Orion Download Log\nName: ${name}\nProvider: ${capturedCandidate.sourceId || "unknown"}\nSource: ${safeSourceLabel(resolvedM3u8Url)}\nKind: ${sourceKind.toUpperCase()}\nPreflight: first media request verified\nStarted: ${new Date().toISOString()}\n${"─".repeat(60)}\n`,
            "utf8",
          );
        } catch {}

        const isSameMedia = (d) =>
          d.tmdbId &&
          d.tmdbId === entry.tmdbId &&
          d.mediaType === entry.mediaType &&
          String(d.season ?? "") === String(entry.season ?? "") &&
          String(d.episode ?? "") === String(entry.episode ?? "");
        const duplicate = downloads.find(isSameMedia);
        if (duplicate) {
          if (["failed", "error", "paused", "interrupted", "cancelled"].includes(duplicate.status)) {
            cleanupDownloadTask(duplicate, { activeProcs, killProcessTree, cleanupTempFiles });
            downloads = downloads.filter((item) => item.id !== duplicate.id);
          } else {
            try { if (cookiePath && fs.existsSync(cookiePath)) fs.unlinkSync(cookiePath); } catch {}
            try { if (fs.existsSync(logPath)) fs.unlinkSync(logPath); } catch {}
            return {
              ok: false,
              code: "duplicate",
              duplicateId: duplicate.id,
              error: duplicate.status === "completed"
                ? "This title is already downloaded. Remove it before downloading again."
                : "This title already has a download task.",
            };
          }
        }
        downloads.push(entry);
        saveDownloads();

        const launch = async () => {
        entry.status = "downloading";
        entry.lastMessage = "Starting…";
        sendProgress({ id, name, status: entry.status, lastMessage: entry.lastMessage });
        let hlsProxy = null;
        let downloadUrl = resolvedM3u8Url;
        if (!useHelper && ["hls-proxy", "dash-proxy"].includes(resolvedStrategy) && resolvedM3u8Url && /^https?:\/\//i.test(resolvedM3u8Url)) {
          try {
            hlsProxy = await (sourceKind === "dash" ? createDashProxy : createHlsProxy)(resolvedM3u8Url, resolvedM3u8Context);
            downloadUrl = hlsProxy.url;
            try {
              fs.appendFileSync(
                logPath,
                `Using scoped ${sourceKind === "dash" ? "DASH" : "HLS"} playback-session transport\n`,
                "utf8",
              );
            } catch {}
          } catch (proxyError) {
            if (sourceKind === "dash") {
              entry.status = "failed";
              entry.lastMessage = "The selected source could not start its download session. Retry this source.";
              cleanupDownloadTask(entry, { activeProcs, killProcessTree, cleanupTempFiles });
              saveDownloads();
              sendProgress({ id, status: entry.status, lastMessage: entry.lastMessage });
              throw new Error(entry.lastMessage);
            }
            try {
              fs.appendFileSync(
                logPath,
                `Local HLS proxy unavailable: ${proxyError.message}\n`,
                "utf8",
              );
            } catch {}
          }
        }

        const outputTemplate = path.join(targetDir, `${entry.outputStem}.%(ext)s`);
        const ffmpegDir = directStatus.ffmpeg?.path ? path.dirname(directStatus.ffmpeg.path) : null;
        const downloadHeaders = buildSafeTransferHeaders(resolvedM3u8Context, userAgent);
        const args = useHelper
          ? [
              "--cli",
              resolvedM3u8Url,
              "-f",
              "mp4 (with Audio)",
              "-r",
              "best",
              "-b",
              "320",
              "-n",
              entry.outputStem,
              "-d",
              targetDir,
            ]
          : [
              "--newline",
              "--no-playlist",
              "--continue",
              ...YT_DLP_RETRY_ARGS,
              "--concurrent-fragments",
              String(entry.fragmentConcurrency),
              "--ffmpeg-location",
              ffmpegDir,
              "--merge-output-format",
              "mp4",
              "-f",
              qualityFormat(qualityPreset),
            ];

        if (!useHelper) {
          if (cookiePath) {
            args.push("--cookies", cookiePath);
          }
          if (userAgent) {
            args.push("--user-agent", userAgent);
          }
          for (const [header, value] of downloadHeaders) {
            if (header.toLowerCase() === "user-agent") continue;
            args.push("--add-headers", `${header}:${value}`);
          }
          args.push("-o", outputTemplate, downloadUrl);
        }

        const env = { ...process.env };
        if (ffmpegDir) {
          const pathKey = process.platform === "win32" ? "Path" : "PATH";
          env[pathKey] = `${ffmpegDir}${path.delimiter}${env[pathKey] || ""}`;
        }

        const proc = spawn(useHelper ? helperPath : directStatus.ytDlp.path, args, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
          env,
        });
        proc.__orionCleanup = () => hlsProxy?.close();
        activeProcs.set(id, proc);

        trackProcess(processContext, id, proc, name, targetDir, logPath, cookiePath, proc.__orionCleanup, {
          ffmpegPath: directStatus.ffmpeg?.path || null,
          recoverTerminalStall: () => resumeDownloadTask(id, { automatic: true }),
        });
        saveDownloads();
        };

        const maxConcurrent = Math.max(1, Math.min(3, Number(concurrency) || 2));
        if (activeProcs.size >= maxConcurrent) {
          entry.status = "queued";
          entry.lastMessage = "Waiting for an available download slot";
          saveDownloads();
          sendProgress({ id, name, status: "queued", lastMessage: entry.lastMessage });
          const queueTimer = setInterval(async () => {
            const queuedEntry = downloads.find((item) => item.id === id);
            if (!queuedEntry || queuedEntry.status !== "queued") {
              clearInterval(queueTimer);
              return;
            }
            if (activeProcs.size >= maxConcurrent) return;
            clearInterval(queueTimer);
            try {
              await launch();
            } catch (error) {
              entry.status = "failed";
              entry.lastMessage = error.message || "Failed to start queued download";
              entry.completedAt = Date.now();
              saveDownloads();
              sendProgress({ id, status: "failed", lastMessage: entry.lastMessage });
            }
          }, 1000);
          return { ok: true, id, queued: true, download: publicDownload(entry) };
        }

        await launch();

        return { ok: true, id, download: publicDownload(entry) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
  );

  ipcMain.handle("pause-download", (_, id) => pauseDownload(id));

  ipcMain.handle("resume-download", async (_, { id }) =>
    resumeDownloadTask(id),
  );

  ipcMain.handle("get-downloads", () => downloads.map(publicDownload));

  ipcMain.handle("delete-download", (_, { id }) => {
    try {
      const entry = downloads.find((item) => item.id === id);
      cleanupDownloadTask(entry, { activeProcs, killProcessTree, cleanupTempFiles });
      if (entry?.driveFileId) {
        try {
          const { googleDriveRequest } = require("../ipc/googleAuthIpc");
          googleDriveRequest(`https://www.googleapis.com/drive/v3/files/${entry.driveFileId}`, { method: "DELETE" }).catch(() => {});
        } catch {}
      }
      downloads = downloads.filter((item) => item.id !== id);
      saveDownloads();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("delete-all-downloads", async () => {
    try {
      let deleted = 0;
      let errors = 0;
      for (const entry of downloads) {
        const result = cleanupDownloadTask(entry, { activeProcs, killProcessTree, cleanupTempFiles });
        deleted += result.deleted;
        errors += result.errors;
      }
      downloads = [];
      saveDownloads();
      return { ok: true, deleted, errors };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("get-downloads-size", async () => {
    let bytes = 0;
    await Promise.all(
      downloads.map(async (dl) => {
        if (!dl.filePath) return;
        try {
          const stat = await fs.promises.stat(dl.filePath);
          if (stat.isFile()) bytes += stat.size;
        } catch {}
      }),
    );
    return { bytes };
  });

  ipcMain.handle("show-in-folder", (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
    else shell.openPath(path.dirname(filePath || ""));
  });

  ipcMain.handle("open-download-log", async (_, filePath) => {
    try {
      const resolved = path.resolve(String(filePath || ""));
      const tempRoot = path.resolve(os.tmpdir()) + path.sep;
      if (!resolved.startsWith(tempRoot) || !path.basename(resolved).startsWith("orion_dl_")) {
        return { ok: false, error: "Invalid download log path" };
      }
      if (!fs.existsSync(resolved)) return { ok: false, error: "The download log no longer exists" };
      const error = await shell.openPath(resolved);
      return error ? { ok: false, error } : { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  filesystemIpc.register({
    getMainWindow,
    resetAppData: async () => {
      downloadStore.clear();
      downloads = [];
      await resetSettingsData?.();
    },
  });

}

module.exports = {
  register,
  loadDownloads,
  saveDownloads,
  killAllDownloads,
  pauseDownload,
  pauseAllDownloads,
  saveDownloads,
  getDownloads: () => downloads,
};
