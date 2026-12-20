import { useEffect, useMemo, useRef, useState } from "react";
import { CloseIcon, DownloadIcon, SettingsIcon, SourceIcon, SubtitlesIcon } from "./common/Icons";
import { storage, STORAGE_KEYS, secureStorage } from "../services/settingsStore";
import { LANG_LABEL } from "../shared/utils/subtitles";
import { preferredDownloadCandidate } from "../features/downloads/services/downloadCandidatePreference";
import { getDesktopDownloadSources, getEffectivePlayerSources } from "../features/player/sources/registry";
import "../styles/components/download-flow.css";

const QUALITY_OPTIONS = [
  ["best", "Best available"],
  ["1080", "Up to 1080p"],
  ["720", "Up to 720p"],
  ["480", "Up to 480p"],
];

function subtitleKey(subtitle, index) {
  return subtitle.file_id || subtitle.direct_url || subtitle.url || `subtitle-${index}`;
}

function subtitleLanguage(subtitle) {
  const raw = String(subtitle.language || subtitle.lang || "").trim();
  const normalized = raw.toLowerCase().replace("_", "-");
  const base = normalized.split("-")[0];
  return {
    code: raw ? normalized.toUpperCase() : "SUB",
    label: LANG_LABEL[normalized] || LANG_LABEL[base] || raw || "Subtitle",
  };
}

function subtitleSource(subtitle) {
  if (subtitle.via_subdl) return "SubDL";
  if (subtitle.via_wyzie || String(subtitle.file_id || "").startsWith("wyzie_")) return "Wyzie";
  return "Stream";
}

function readinessDetail(diagnostic) {
  if (!diagnostic) return "";
  const stage = {
    root_manifest: "the source playlist",
    media_playlist: "a video playlist",
    first_media: "the first video segment",
    direct_video: "the video file",
    manifest_child: "a video request",
  }[diagnostic.stage] || "the video request";
  const host = diagnostic.host ? ` on ${diagnostic.host}` : "";
  const status = Number(diagnostic.statusCode) >= 400 ? ` (HTTP ${diagnostic.statusCode})` : "";
  return `Check stopped at ${stage}${host}${status}.`;
}

export default function DownloadModal({
  onClose,
  preparing = false,
  preparationError = "",
  onPrepareSource,
  preparationSourceId = null,
  currentPlaybackSourceId,
  captureSessionId,
  m3u8Url,
  m3u8Context,
  preferredCandidateId,
  subtitles = [],
  mediaName,
  onOpenSettings,
  onDownloadStarted,
  mediaId,
  mediaType,
  season,
  episode,
  posterPath,
  tmdbId,
  expectedDurationSeconds,
  expectedDurationConfidence = "exact",
}) {
  const [step, setStep] = useState("options");
  const [sourceChoice, setSourceChoice] = useState("");
  const [subtitleChoice, setSubtitleChoice] = useState(() => storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) === false ? "none" : "auto");
  const startInFlightRef = useRef(false);
  const preparationRequestRef = useRef(null);
  const [recoverySourceId, setRecoverySourceId] = useState("");
  const downloadSources = getDesktopDownloadSources(mediaType);
  const eligibleCandidate = candidate => downloadSources.some(source => source.id === candidate.sourceId);
  const [candidates, setCandidates] = useState([]);
  const [candidateId, setCandidateId] = useState(preferredCandidateId || m3u8Context?.candidateId || m3u8Context?.id || "");
  const [quality, setQuality] = useState(() => storage.get(STORAGE_KEYS.DOWNLOAD_QUALITY) || "best");
  const [downloadPath, setDownloadPath] = useState(() => storage.get(STORAGE_KEYS.DOWNLOAD_PATH) || "");
  const [toolStatus, setToolStatus] = useState(null);
  const [installing, setInstalling] = useState(false);
  const [installProgress, setInstallProgress] = useState(null);
  const [advanced, setAdvanced] = useState(false);
  const [availableSubtitles, setAvailableSubtitles] = useState(subtitles);
  const [selectedSubs, setSelectedSubs] = useState(() => new Set(subtitles.slice(0, 2).map((_, index) => index)));
  const [subtitleStatus, setSubtitleStatus] = useState("");
  const [subtitleState, setSubtitleState] = useState(subtitles.length ? "ready" : "idle");
  const [preferredSubtitleKey, setPreferredSubtitleKey] = useState("");
  const [subtitleProviders, setSubtitleProviders] = useState({ subdl: false, wyzie: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detectingSeconds, setDetectingSeconds] = useState(0);
  const [readiness, setReadiness] = useState({ candidateId: "", sessionId: "", status: "idle", error: "", diagnostic: null });
  const [readinessRetry, setReadinessRetry] = useState(0);
  const manualCandidateSelectionRef = useRef(false);
  const preferredCandidateRef = useRef(preferredCandidateId);
  const verifiedAutoSelectionRef = useRef(null);
  const matchingCandidatesRef = useRef([]);
  useEffect(() => { verifiedAutoSelectionRef.current = null; }, [captureSessionId]);
  useEffect(() => { preferredCandidateRef.current = preferredCandidateId; }, [preferredCandidateId]);

  // Follow only recovery from a Detail request this dialog actually started.
  // A pre-existing capture or a live Player must never override a new choice.
  useEffect(() => {
    const request = preparationRequestRef.current;
    if (!request?.sourceId || !preparationSourceId) return;
    if (preparing && preparationSourceId === request.sourceId) request.started = true;
    if (request.started && preparationSourceId !== request.sourceId
      && getDesktopDownloadSources(mediaType).some(source => source.id === preparationSourceId)) {
      setRecoverySourceId(preparationSourceId);
    }
  }, [preparationSourceId, preparing, mediaType]);
  const candidateSourceId = recoverySourceId || sourceChoice;
  const sourceLabel = id => getEffectivePlayerSources().find(source => source.id === id)?.label || id;
  const recoveryNotice = recoverySourceId
    ? sourceLabel(sourceChoice) + " could not be prepared. Orion recovered with " + sourceLabel(recoverySourceId) + "." : "";
  const matchingCandidates = useMemo(
    () => candidates.filter(candidate => !candidateSourceId || candidate.sourceId === candidateSourceId),
    [candidates, candidateSourceId],
  );
  const recommendedCandidate = useMemo(() => preferredDownloadCandidate(matchingCandidates), [matchingCandidates]);
  // Detail's native-verified result outranks URL heuristics until the user chooses another capture.
  const verifiedCandidate = !manualCandidateSelectionRef.current
    ? matchingCandidates.find(item => item.id === preferredCandidateId) : null;
  matchingCandidatesRef.current = matchingCandidates;
  const autoSelection = verifiedAutoSelectionRef.current;
  const autoVerifiedCandidate = !manualCandidateSelectionRef.current && autoSelection?.sessionId === captureSessionId
    ? matchingCandidates.find(item => item.id === autoSelection.candidateId) : null;
  const selectedCandidate = verifiedCandidate || autoVerifiedCandidate || matchingCandidates.find(item => item.id === candidateId) || recommendedCandidate || null;
  const waitingForCapture = !preparing && !preparationError && !onPrepareSource && !selectedCandidate;
  const playbackSourceMismatch = !onPrepareSource && currentPlaybackSourceId && sourceChoice && sourceChoice !== currentPlaybackSourceId;
  const selectedSourceLabel = getEffectivePlayerSources().find((source) => source.id === selectedCandidate?.sourceId)?.label
    || selectedCandidate?.sourceId || "Unknown source";
  const selectedReadiness = readiness.candidateId === selectedCandidate?.id && readiness.sessionId === captureSessionId
    ? readiness : { status: "checking" };

  useEffect(() => {
    const id = selectedCandidate?.id;
    if (!id || !captureSessionId || preparing) {
      setReadiness({ candidateId: "", sessionId: "", status: "idle", error: "", diagnostic: null });
      return undefined;
    }
    let disposed = false;
    setReadiness({ candidateId: id, sessionId: captureSessionId, status: "checking", error: "", diagnostic: null });
    const publish = (candidateId, result) => setReadiness({
      candidateId, sessionId: captureSessionId,
      status: result?.ok && result?.verified === true ? "ready" : "failed",
      error: result?.error || "Orion could not verify media bytes from this source.",
      diagnostic: result?.diagnostic || null,
    });
    const verify = async () => {
      const handoff = verifiedAutoSelectionRef.current;
      let result;
      if (handoff?.sessionId === captureSessionId && handoff.candidateId === id && handoff.result) {
        result = handoff.result;
        handoff.result = null; // Consume the completed check once, without checking it again on selection.
      } else result = await window.electron?.preflightStream?.(id);
      if (disposed) return;
      const liveAutomatic = !onPrepareSource && !preferredCandidateId && !manualCandidateSelectionRef.current
        && downloadSources.some(source => source.id === selectedCandidate.sourceId && !source.animeOnly);
      const upgradeHls = liveAutomatic && selectedCandidate.kind === "hls"
        && (result?.code === "no_audio" || (result?.ok && result?.verified === true && result.isMaster === false));
      const recoverFailedCapture = liveAutomatic && result?.ok === false && result?.code !== "no_audio";
      if (upgradeHls || recoverFailedCapture) {
        // Verify bounded same-provider alternatives after failure; HLS audio upgrades still require a master.
        // Native admission remains authoritative. Do not replace a manual choice or change the live provider.
        const alternatives = matchingCandidatesRef.current.filter(candidate => candidate.id !== id
          && candidate.sessionId === captureSessionId && candidate.sourceId === selectedCandidate.sourceId && (!upgradeHls || candidate.kind === "hls")).slice(0, 4);
        for (const candidate of alternatives) {
          if (disposed || manualCandidateSelectionRef.current) return;
          let checked;
          try { checked = await window.electron?.preflightStream?.(candidate.id); } catch { continue; }
          if (disposed || manualCandidateSelectionRef.current) return;
          if (!checked?.ok || checked.verified !== true || (upgradeHls && checked.isMaster !== true)) continue;
          verifiedAutoSelectionRef.current = { sessionId: captureSessionId, candidateId: candidate.id, result: checked };
          setCandidateId(candidate.id);
          publish(candidate.id, checked);
          return;
        }
      }
      // Keep a verified live selection when passive capture adds a higher-ranked stream.
      if (!disposed && !onPrepareSource && !manualCandidateSelectionRef.current
        && result?.ok && result.verified === true) {
        verifiedAutoSelectionRef.current = { sessionId: captureSessionId, candidateId: id };
      }
      if (!disposed) publish(id, result);
    };
    void verify()
      .catch(() => {
        if (!disposed) setReadiness({
          candidateId: id, sessionId: captureSessionId, status: "failed",
          error: "Orion could not verify media bytes from this source.", diagnostic: null,
        });
      });
    return () => { disposed = true; };
  }, [captureSessionId, selectedCandidate?.id, readinessRetry, preparing]);

  const syncCandidateSelection = (next) => {
    setCandidateId((current) => {
      const currentStillExists = next.some((item) => item.id === current);
      if (manualCandidateSelectionRef.current && currentStillExists) return current;
      // The long-lived capture refresh must read the latest verified result, not its initial closure.
      const preferredId = preferredCandidateRef.current;
      if (preferredId && next.some((item) => item.id === preferredId)) return preferredId;
      const automatic = verifiedAutoSelectionRef.current;
      if (automatic?.sessionId === captureSessionId && next.some(item => item.id === automatic.candidateId)) return automatic.candidateId;
      return preferredDownloadCandidate(next)?.id || (currentStillExists ? current : "");
    });
  };

  const refresh = async () => {
    if (!window.electron) return;
    const [streams, status] = await Promise.all([
      captureSessionId ? window.electron.listStreamCandidates?.({ sessionId: captureSessionId }) || [] : [],
      window.electron.getDownloaderStatus(),
    ]);
    const next = Array.isArray(streams)
      ? streams.filter(eligibleCandidate) : [];
    setCandidates(next);
    syncCandidateSelection(next);
    setToolStatus(status);
  };

  useEffect(() => {
    manualCandidateSelectionRef.current = false;
    refresh();
  }, [captureSessionId, m3u8Context?.candidateId, m3u8Context?.id, preferredCandidateId]);

  useEffect(() => {
    const startedAt = Date.now();
    const refreshCandidates = async () => {
      if (!captureSessionId) {
        setCandidates([]);
        return;
      }
      const streams = await window.electron?.listStreamCandidates?.({
        sessionId: captureSessionId,
      });
      const next = Array.isArray(streams)
      ? streams.filter(eligibleCandidate) : [];
      setCandidates(next);
      syncCandidateSelection(next);
      setDetectingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    };
    const timer = window.setInterval(refreshCandidates, 1000);
    const handler = window.electron?.onM3u8Found?.((candidate) => {
      if (!captureSessionId || candidate?.sessionId !== captureSessionId) return;
      refreshCandidates();
    });
    return () => {
      window.clearInterval(timer);
      if (handler) window.electron?.offM3u8Found?.(handler);
    };
  }, [captureSessionId]);

  useEffect(() => {
    if (!window.electron?.onDownloaderToolsProgress) return undefined;
    const handler = window.electron.onDownloaderToolsProgress((update) => {
      setInstallProgress(update);
      if (update?.error) setError(update.error);
    });
    return () => window.electron.offDownloaderToolsProgress(handler);
  }, []);

  useEffect(() => {
    let mounted = true;
    const providerLabel = subtitleChoice === "wyzie" ? "Wyzie" : "SubDL";
    if (subtitleChoice === "none") {
      setSubtitleState("disabled");
      setSubtitleStatus("");
      return () => { mounted = false; };
    }
    const enabled =
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== 0 &&
      storage.get(STORAGE_KEYS.SUBTITLE_ENABLED) !== "0";
    if (!enabled || !tmdbId || !window.electron?.searchSubtitles) {
      if (!enabled) {
        setSubtitleState("disabled");
        setSubtitleStatus("Automatic subtitle search is disabled in Settings.");
      } else if (subtitles.length) {
        setSubtitleState("ready");
        setSubtitleStatus(`${subtitles.length} subtitle track${subtitles.length === 1 ? "" : "s"} detected in the stream.`);
      }
      return () => { mounted = false; };
    }
    const preferredLanguage = storage.get(STORAGE_KEYS.SUBTITLE_LANG) || "en";
    setSubtitleState("searching");
    setSubtitleStatus(`Searching for ${preferredLanguage.toUpperCase()} subtitles…`);
    Promise.all([
      secureStorage.get(STORAGE_KEYS.SUBDL_API_KEY),
      secureStorage.get(STORAGE_KEYS.WYZIE_API_KEY),
    ]).then(async ([subdlApiKey, wyzieApiKey]) => {
      if (!mounted) return;
      const providers = {
        subdl: Boolean(String(subdlApiKey || "").trim()),
        wyzie: Boolean(String(wyzieApiKey || "").trim()),
      };
      setSubtitleProviders(providers);
      if ((subtitleChoice === "auto" && !providers.subdl && !providers.wyzie)
        || (subtitleChoice !== "auto" && !providers[subtitleChoice])) {
        setSubtitleState("setup");
        setSubtitleStatus(subtitleChoice === "auto" ? "Connect SubDL or Wyzie to search for downloadable subtitles."
          : "Connect " + providerLabel + " in Subtitle settings to search for downloadable subtitles.");
        return;
      }
      const result = await window.electron.searchSubtitles({
        tmdbId,
        mediaType,
        season,
        episode,
        languages: preferredLanguage,
        subdlApiKey: subdlApiKey || "",
        wyzieApiKey: wyzieApiKey || "",
        ...(subtitleChoice === "auto" ? {} : { provider: subtitleChoice }),
      });
      if (!mounted) return;
      const results = (Array.isArray(result?.results) ? result.results : []).filter(subtitle =>
        subtitleChoice === "auto" || subtitleSource(subtitle).toLowerCase() === subtitleChoice);
      if (!result?.ok || !results.length) {
        setAvailableSubtitles(subtitles);
        setSubtitleState("error");
        setSubtitleStatus(subtitleChoice === "auto" ? result?.error || "No automatic subtitles found."
          : "No " + providerLabel + " subtitles found for this title.");
        return;
      }
      const combined = [...subtitles];
      for (const subtitle of results.slice(0, 6)) {
        const key = subtitle.file_id || subtitle.direct_url || subtitle.url;
        if (!combined.some((item) => (item.file_id || item.direct_url || item.url) === key)) {
          combined.push(subtitle);
        }
      }
      setAvailableSubtitles(combined);
      const preferredKey = subtitleKey(results[0], 0);
      setPreferredSubtitleKey(preferredKey);
      setSelectedSubs((current) => {
        const next = new Set(current);
        const preferredIndex = combined.findIndex(
          (item, index) => subtitleKey(item, index) === preferredKey,
        );
        if (preferredIndex >= 0) {
          const preferred = [preferredIndex, ...next].slice(0, 2);
          return new Set(preferred);
        }
        return next;
      });
      setSubtitleState("ready");
      setSubtitleStatus(results.length + " subtitle option" + (results.length === 1 ? "" : "s") + " found. The preferred match is selected.");
    }).catch((searchError) => {
      if (mounted) {
        setSubtitleState("error");
        setSubtitleStatus(searchError.message || "Subtitle search failed.");
      }
    });
    return () => { mounted = false; };
  }, [tmdbId, mediaType, season, episode, subtitles, subtitleChoice]);

  const visibleSubtitles = availableSubtitles.map((subtitle, index) => ({ subtitle, index }))
    .filter(({ subtitle }) => subtitleChoice === "auto" || subtitleSource(subtitle).toLowerCase() === subtitleChoice);
  const chosenSubtitles = subtitleChoice === "none" ? [] : visibleSubtitles
    .filter(({ index }) => selectedSubs.has(index)).slice(0, 2).map(({ subtitle }) => subtitle);
  const ready = selectedCandidate && selectedReadiness.status === "ready" && !preparing && !preparationError;
  useEffect(() => { if (step === "prepare" && ready) setStep("ready"); }, [step, ready]);
  const continueOptions = () => { setError(""); setStep(ready ? "ready" : "prepare"); };
  const prepare = () => {
    if (ready) { setStep("ready"); return; }
    if (!preparing && selectedCandidate) setReadinessRetry(value => value + 1);
    else if (!preparing && onPrepareSource) {
      preparationRequestRef.current = { sourceId: sourceChoice, started: false };
      setRecoverySourceId("");
      onPrepareSource(sourceChoice || undefined);
    }
  };

  const installTools = async () => {
    setInstalling(true);
    setError("");
    setInstallProgress({ step: "Preparing", progress: 0 });
    try {
      if (!window.electron?.installDownloaderTools) {
        throw new Error("Orion's desktop bridge is unavailable. Restart Orion and try again.");
      }
      const result = await window.electron.installDownloaderTools();
      if (!result?.ok) {
        setError(result?.error || "Downloader tools could not be installed.");
      } else if (result.status) {
        setToolStatus(result.status);
      }
    } catch (installError) {
      setError(installError?.message || "Downloader tools could not be installed.");
    } finally {
      setInstalling(false);
      await refresh();
    }
  };

  const chooseFolder = async () => {
    const folder = await window.electron?.pickFolder?.();
    if (!folder) return;
    storage.set(STORAGE_KEYS.DOWNLOAD_PATH, folder);
    setDownloadPath(folder);
  };

  const start = async () => {
    if (startInFlightRef.current || busy || installing) return;
    if (!downloadPath) {
      setError("Choose a download folder first.");
      return;
    }
    if (!toolStatus?.exists) {
      await installTools();
      return;
    }
    if (!selectedCandidate) {
      setError("No video stream has been captured yet. Start playback, wait a moment, then retry.");
      return;
    }
    if (selectedReadiness.status !== "ready") {
      setError("This source has not passed the media-byte check. Choose another captured source or retry the check.");
      return;
    }
    startInFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
    let preflight = null;
    if (selectedCandidate) {
      preflight = await window.electron.preflightStream(selectedCandidate.id);
      if (!preflight?.ok || preflight?.verified !== true) {
        setBusy(false);
        setError(preflight?.error || "The selected stream is not downloadable.");
        setReadiness({
          candidateId: selectedCandidate.id, sessionId: captureSessionId, status: "failed",
          error: preflight?.error || "The selected stream is not downloadable.",
          diagnostic: preflight?.diagnostic || null,
        });
        return;
      }
    }
    storage.set(STORAGE_KEYS.DOWNLOAD_QUALITY, quality);
    const result = await window.electron.runDownload({
      candidateId: selectedCandidate.id,
      captureSessionId,
      name: mediaName,
      downloadPath,
      mediaId,
      mediaType,
      season,
      episode,
      posterPath,
      tmdbId,
      expectedDurationSeconds: Number(expectedDurationSeconds) > 0 ? Number(expectedDurationSeconds) : null,
      expectedDurationConfidence,
      qualityPreset: quality,
      concurrency: storage.get(STORAGE_KEYS.DOWNLOAD_CONCURRENCY) || 2,
      fragmentConcurrency: storage.get(STORAGE_KEYS.DOWNLOAD_FRAGMENT_CONCURRENCY) || 6,
      downloadStrategy: preflight?.strategy || "auto",
      subtitles: chosenSubtitles,
      downloaderEngine: "auto",
    });
    setBusy(false);
    if (!result?.ok) {
      setError(result?.error || "The download could not be started.");
      if (result?.code) {
        setReadiness({
          candidateId: selectedCandidate.id, sessionId: captureSessionId, status: "failed",
          error: result?.error || "The source must be checked again.",
          diagnostic: result?.diagnostic || null,
        });
      }
      return;
    }
    onDownloadStarted?.(result.download || {
      id: result.id,
      name: mediaName,
      mediaId,
      tmdbId,
      mediaType,
      season,
      episode,
      posterPath,
      status: "downloading",
      progress: 0,
      qualityPreset: quality,
    });
    onClose();
    } catch {
      setError("Orion could not start this download. Try again.");
    } finally {
      startInFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="download-modal-backdrop" onClick={onClose} role="presentation">
      <div className="download-dialog" role="dialog" aria-modal="true" aria-labelledby="download-title" onClick={(event) => event.stopPropagation()}>
        <button className="download-dialog-close" onClick={onClose} aria-label="Close downloader"><CloseIcon size={15} /></button>
        <div className="download-dialog-heading">
          <span className="download-dialog-icon"><DownloadIcon size={24} /></span>
          <div><h2 id="download-title">Download</h2><p>{mediaName}</p></div>
        </div>

        <ol className="download-step-rail" aria-label="Download steps">
          {["options", "prepare", "ready"].map((value, index) => <li key={value} aria-current={step === value ? "step" : undefined}>
            <span>{index + 1}</span>{value.toUpperCase()}
          </li>)}
        </ol>
        {step === "options" && <section className="download-options" aria-label="Download options">
          <div className="download-provider-field">
          <label className="download-field"><span>Provider</span>
            <select value={sourceChoice} onChange={event => {
              preparationRequestRef.current = null;
              setRecoverySourceId(""); setSourceChoice(event.target.value); setError("");
            }}>
              <option value="">Auto</option>
              {downloadSources.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
            </select>
          </label>
          {!onPrepareSource && currentPlaybackSourceId && <div className="download-playing-source" aria-label="Current playback source">
            <SourceIcon size={14} /><span>Playing on <strong>{sourceLabel(currentPlaybackSourceId)}</strong></span>
          </div>}
          </div>
          <label className="download-field"><span>Subtitles</span>
            <select value={subtitleChoice} onChange={event => setSubtitleChoice(event.target.value)}>
              <option value="auto">Automatic</option><option value="subdl">SubDL</option>
              <option value="wyzie">Wyzie</option><option value="none">None</option>
            </select>
          </label>
        </section>}
        {step !== "options" && <div className={`download-readiness ${ready ? "ready" : selectedReadiness.status === "failed" || preparationError ? "failed" : "waiting"}`} role="status">
          <strong>{ready ? "Ready ✓" : preparationError || selectedReadiness.status === "failed" ? "Not available" : waitingForCapture ? "Waiting for downloadable video" : "Preparing source"}</strong>
          <span>{ready ? recoveryNotice || selectedSourceLabel : preparationError || (selectedReadiness.status === "failed" ? selectedReadiness.error || "This source could not be prepared. Try again or choose another provider." : waitingForCapture ?
            playbackSourceMismatch ? `Playing on ${sourceLabel(currentPlaybackSourceId)}. Choose ${sourceLabel(sourceChoice)} in Player first, then reopen Download.` :
            `Orion has not captured a downloadable video${candidateSourceId ? " from " + sourceLabel(candidateSourceId) : ""} yet.` :
            "Orion will check this source and return here automatically when it is ready.")}</span>
          {!ready && !preparing && <button type="button" className="download-detect-refresh" onClick={() => {
            if (selectedCandidate) setReadinessRetry(value => value + 1);
            else if (onPrepareSource) prepare();
            else refresh();
          }}>Try again</button>}
          {!ready && !onPrepareSource && !selectedCandidate && <span>Choose a playback source in Player, then reopen Download.</span>}
        </div>}
        {step === "ready" && <dl className="download-ready-summary">
          <div><dt>Provider</dt><dd>{selectedSourceLabel}</dd></div>
          <div><dt>Subtitles</dt><dd>{subtitleChoice === "none" ? "None" : subtitleState === "searching" ? "Checking…" : chosenSubtitles.length ? `${chosenSubtitles.length} selected` : "Unavailable"}</dd></div>
          <div><dt>Quality</dt><dd>{QUALITY_OPTIONS.find(([value]) => value === quality)?.[1]}</dd></div>
          <div><dt>Save to</dt><dd>{downloadPath}</dd></div>
        </dl>}

        {step !== "options" && matchingCandidates.length > 1 && (
          <div className="download-field">
            <button className="download-advanced-toggle" onClick={() => setAdvanced((value) => !value)}>
              {advanced ? "Hide" : "Choose"} captured source ({matchingCandidates.length})
            </button>
            {advanced && (
              <select value={selectedCandidate?.id || ""} onChange={(event) => { manualCandidateSelectionRef.current = true; setCandidateId(event.target.value); }}>
                {matchingCandidates.map((candidate, index) => (
                  <option key={candidate.id} value={candidate.id}>#{index + 1} {getEffectivePlayerSources().find((source) => source.id === candidate.sourceId)?.label || candidate.sourceId || "Source"} · {candidate.host} — {candidate.rankReason}{candidate.id === recommendedCandidate?.id ? " (Recommended)" : ""}</option>
                ))}
              </select>
            )}
          </div>
        )}

        <div className="download-form-grid" hidden={step !== "options"}>
          <label className="download-field"><span>Quality</span><select value={quality} onChange={(event) => setQuality(event.target.value)}>{QUALITY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <div className="download-field"><span>Destination</span><button className="download-path-button" onClick={chooseFolder} title={downloadPath}>{downloadPath || "Choose folder…"}</button></div>
        </div>

        {step === "ready" && subtitleChoice !== "none" && (availableSubtitles.length > 0 || subtitleStatus) && (
          <section className="download-subtitles" aria-labelledby="download-subtitles-title">
            <div className="download-subtitles-header">
              <span className="download-subtitles-icon"><SubtitlesIcon size={17} /></span>
              <div>
                <div className="download-subtitles-title-row">
                  <strong id="download-subtitles-title">Subtitles</strong>
                  {chosenSubtitles.length > 0 && <span className="download-subtitles-count">{chosenSubtitles.length} selected · Choose up to 2</span>}
                  {subtitleProviders.subdl && <span className="download-subtitles-provider subdl">SubDL</span>}
                  {subtitleProviders.wyzie && <span className="download-subtitles-provider wyzie">Wyzie</span>}
                </div>
                <span>Saved beside the video as playable sidecar files.</span>
              </div>
              {visibleSubtitles.length > 0 && (
                <div className="download-subtitles-actions" aria-label="Subtitle selection controls">
                  <button type="button" onClick={() => setSelectedSubs(new Set(visibleSubtitles.slice(0, 2).map(({ index }) => index)))} disabled={chosenSubtitles.length === Math.min(2, visibleSubtitles.length)}>Preferred</button>
                  <button type="button" onClick={() => setSelectedSubs(new Set())} disabled={selectedSubs.size === 0}>None</button>
                </div>
              )}
            </div>

            {subtitleStatus && (
              <div className={`download-subtitles-status ${subtitleState}`} role="status">
                {subtitleState === "searching" && <span className="download-subtitles-spinner" aria-hidden="true" />}
                <span>{subtitleStatus}</span>
              </div>
            )}

            {subtitleState === "setup" && (
              <div className="download-subtitles-setup">
                <strong>One-time subtitle setup</strong>
                <p>Subtitle providers use your own API key. Choose either service, copy its key, then save it in Orion’s Subtitle settings.</p>
                <ol>
                  <li><span>SubDL</span> Create a free account and copy the API key from Settings.</li>
                  <li><span>Wyzie</span> Redeem or create a key, then copy the <code>wyzie-…</code> value.</li>
                </ol>
                <div>
                  <button type="button" onClick={() => window.electron?.openExternal("https://subdl.com/settings")}>Get SubDL API key ↗</button>
                  <button type="button" onClick={() => window.electron?.openExternal("https://store.wyzie.io/redeem")}>Get Wyzie API key ↗</button>
                  <button type="button" className="primary" onClick={() => onOpenSettings?.("subtitles")}>Configure in Settings</button>
                </div>
              </div>
            )}

            {subtitleState !== "setup" && visibleSubtitles.length > 0 ? (
              <div className="download-subtitles-list">
                {visibleSubtitles.map(({ subtitle, index }) => {
                  const language = subtitleLanguage(subtitle);
                  const source = subtitleSource(subtitle);
                  const selected = selectedSubs.has(index);
                  const recommended = subtitleKey(subtitle, index) === preferredSubtitleKey;
                  const release = subtitle.release || subtitle.file_name || subtitle.name || `${language.label} subtitle`;
                  return (
                    <label className={`download-subtitle-option ${selected ? "selected" : ""}`} key={`${subtitleKey(subtitle, index)}-${index}`}>
                      <input
                        disabled={!selected && chosenSubtitles.length >= 2}
                        type="checkbox"
                        checked={selected}
                        onChange={() => setSelectedSubs((current) => {
                          const next = new Set(current);
                          next.has(index) ? next.delete(index) : next.add(index);
                          return next;
                        })}
                      />
                      <span className="download-subtitle-check" aria-hidden="true">{selected ? "✓" : ""}</span>
                      <span className="download-subtitle-language">
                        <strong>{language.code}</strong>
                        <small>{language.label}</small>
                      </span>
                      <span className="download-subtitle-details">
                        <span className="download-subtitle-release" title={release}>{release}</span>
                        <span className="download-subtitle-meta">
                          <b className={`source-${source.toLowerCase()}`}>{source}</b>
                          {recommended && <em>Best match</em>}
                          {subtitle.hearing_impaired && <span title="Includes hearing-impaired cues">CC</span>}
                          {subtitle.ai_translated && <span title="AI translated">AI</span>}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : subtitleState !== "searching" && subtitleState !== "setup" ? (
              <div className="download-subtitles-empty">No selectable subtitle tracks are currently available.</div>
            ) : null}

            <button type="button" className="download-subtitles-settings" onClick={() => onOpenSettings?.("subtitles")}>
              <SettingsIcon size={13} /> Subtitle preferences
            </button>
          </section>
        )}

        {!toolStatus?.exists && (
          <div className="download-tools-warning"><strong>Downloader tools required</strong><span>{installProgress?.step || "Orion will install its managed yt-dlp and ffmpeg tools."}</span>{installProgress && <progress max="100" value={installProgress.progress || 0} />}</div>
        )}
        {error && <div className="download-error" role="alert">{error}</div>}

        <div className="download-dialog-actions">
          <button className="btn btn-ghost" onClick={() => onOpenSettings?.("downloads")}>Settings</button>
          <button className="btn btn-secondary" disabled={busy || installing} onClick={step === "options" ? onClose : () => { setError(""); setStep("options"); }}>{step === "options" ? "Cancel" : "Back"}</button>
          <button className="btn btn-primary" onClick={step === "options" ? continueOptions : step === "prepare" ? prepare : toolStatus?.exists ? start : installTools}
            disabled={busy || installing || !downloadPath || (mediaType === "tv" && (!season || !episode)) ||
              (step === "ready" && (!ready || (subtitleChoice !== "none" && subtitleState === "searching"))) ||
              (step === "prepare" && (preparing || (selectedCandidate && selectedReadiness.status === "checking") || (!selectedCandidate && !onPrepareSource)))}>
            {installing ? "Installing…" : busy ? "Starting…" : step === "options" ? "Continue" : step === "prepare" ? preparing ? "Preparing…" : "Prepare" : toolStatus?.exists ? "Start Download" : "Install downloader"}
          </button>
        </div>
      </div>
    </div>
  );
}
