import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, SearchIcon } from "../../components/common/Icons";
import DesktopPageHeader from "../../components/common/DesktopPageHeader";
import OrionGuideModal from "../../components/common/OrionGuideModal";
import SubtitleDownloaderModal from "../../components/SubtitleDownloaderModal";
import { storage, STORAGE_KEYS } from "../../services/settingsStore";
import LocalPlayer from "./components/LocalPlayer";
import CompletedSeriesCard from "./components/CompletedSeriesCard";
import { buildDownloadRows, completedSeriesKey, downloadStatusGroup as statusGroup, formatDownloadBytes as formatBytes, isEpisodeDownload, visibleDownloadRows } from "./services/downloadPresentation";
import "../../styles/components/download-series.css";

const STATUS_LABEL = {
  queued: "Queued", preflighting: "Checking source", downloading: "Downloading",
  processing: "Finishing", paused: "Paused", interrupted: "Interrupted",
  completed: "Completed", failed: "Failed", error: "Failed", cancelled: "Cancelled",
};

function formatDate(timestamp) {
  if (!timestamp) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(timestamp));
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds % 3600 / 60);
  const s = Math.floor(seconds % 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

export default function DownloadsPage({
  downloads = [], onDeleteDownload, highlightId, onClearHighlight, searchOpen,
  onSearchClose, onSettings, onUpdateDownload, onHistory, onSaveProgress,
  onMarkWatched, onOpenMiniPlayer, googleProfile,
}) {
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [mediaFilter, setMediaFilter] = useState("all");
  const [sortBy, setSortBy] = useState(() => storage.get(STORAGE_KEYS.DL_SORT_BY) || "newest");
  const [actionError, setActionError] = useState("");
  const [subtitleDownload, setSubtitleDownload] = useState(null);
  const [localPlayback, setLocalPlayback] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [now, setNow] = useState(Date.now());
  const [backupStates, setBackupStates] = useState({});
  const [showGuide, setShowGuide] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const searchRef = useRef(null);

  const backupToCloud = async (item) => {
    if (!window.electron?.uploadMediaFile) return;
    setBackupStates((current) => ({ ...current, [item.id]: "uploading" }));
    setActionError("");
    try {
      const metadata = {
        mediaType: item.mediaType,
        name: item.name,
        season: item.season
      };
      const res = await window.electron.uploadMediaFile(item.filePath, item.name, metadata);
      if (res?.ok && res.fileId) {
        onUpdateDownload?.(item.id, { driveFileId: res.fileId });
        setBackupStates((current) => ({ ...current, [item.id]: "success" }));
        setTimeout(() => {
          setBackupStates((current) => {
            const next = { ...current };
            delete next[item.id];
            return next;
          });
        }, 3000);
      } else {
        setBackupStates((current) => ({ ...current, [item.id]: "error" }));
        setActionError(res?.error || "Failed to upload file to Google Drive.");
      }
    } catch (err) {
      setBackupStates((current) => ({ ...current, [item.id]: "error" }));
      setActionError(err.message || "An unexpected error occurred during upload.");
    }
  };

  const offloadFile = async (item) => {
    if (!window.electron?.offloadFile) return;
    const confirm = window.confirm("Are you sure you want to remove the local video file? It will remain playable by streaming from your Google Drive backup.");
    if (!confirm) return;
    setActionError("");

    const res = await window.electron.offloadFile(item.id);
    if (res?.ok) {
      onUpdateDownload?.(item.id, { filePath: null });
    } else {
      setActionError(res?.error || "Failed to remove local file.");
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);
  useEffect(() => { storage.set(STORAGE_KEYS.DL_SORT_BY, sortBy); }, [sortBy]);
  useEffect(() => {
    if (!highlightId) return;
    const item = downloads.find((download) => download.id === highlightId);
    if (item) {
      setTab(statusGroup(item.status));
      setQuery("");
      setMediaFilter("all");
      const key = completedSeriesKey(item);
      if (key) setExpandedGroups((current) => new Set([...current, key]));
    }
    const timer = setTimeout(() => {
      document.querySelector(`[data-download-id="${highlightId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      onClearHighlight?.();
    }, 150);
    return () => clearTimeout(timer);
  }, [highlightId, downloads, onClearHighlight]);

  const rows = useMemo(() => buildDownloadRows(downloads), [downloads]);
  const counts = useMemo(() => rows.reduce((result, row) => {
    result.all += 1;
    result[row.status] += 1;
    return result;
  }, { all: 0, active: 0, completed: 0, failed: 0 }), [rows]);
  const visible = useMemo(() => visibleDownloadRows(rows, { tab, mediaFilter, query, sortBy }), [rows, tab, mediaFilter, query, sortBy]);

  const pause = async (item) => {
    const result = await window.electron.pauseDownload(item.id);
    if (result?.ok) onUpdateDownload?.(item.id, { status: "paused", lastMessage: "Paused", updatedAt: Date.now() });
    else setActionError(result?.error || "Could not pause this download.");
  };
  const resume = async (item) => {
    setActionError("");
    const result = await window.electron.resumeDownload({ id: item.id });
    if (result?.ok) onUpdateDownload?.(item.id, { status: "downloading", lastMessage: "Resuming…", updatedAt: Date.now() });
    else setActionError(result?.error || "Could not resume this download.");
  };
  const remove = async (item) => {
    setActionError("");
    const result = await window.electron.deleteDownload({ id: item.id, filePath: item.filePath || null });
    if (result?.ok) onDeleteDownload?.(item.id);
    else setActionError(result?.error || "Could not remove this download.");
  };
  const pauseAll = async () => {
    for (const item of downloads.filter((entry) => entry.status === "downloading")) await pause(item);
  };
  const resumeAll = async () => {
    for (const item of downloads.filter((entry) => ["paused", "interrupted"].includes(entry.status))) await resume(item);
  };
  const retryFailed = async () => {
    setActionError("");
    for (const item of downloads.filter((entry) => statusGroup(entry.status) === "failed")) await resume(item);
  };
  const clearFailed = async () => {
    if (!window.confirm("Remove all failed download records? Partial files for these tasks will also be cleaned up.")) return;
    for (const item of downloads.filter((entry) => statusGroup(entry.status) === "failed")) await remove(item);
  };
  useEffect(() => {
    const alive = new Set(downloads.map((d) => d.id));
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => alive.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [downloads]);
  const visibleItems = useMemo(
    () => visible.flatMap((row) => (row.kind === "series" ? row.items : [row.item])),
    [visible],
  );
  const toggleSelectItem = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };
  const toggleSelectSeries = (items) => {
    const allSelected = items.every((item) => selectedIds.has(item.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        if (allSelected) next.delete(item.id);
        else next.add(item.id);
      }
      return next;
    });
  };
  const exitSelectMode = () => {
    setSelecting(false);
    setSelectedIds(new Set());
  };
  const deleteSelected = async () => {
    const targets = downloads.filter((entry) => selectedIds.has(entry.id));
    if (!targets.length) return;
    const label = targets.length === 1 ? "1 download" : `${targets.length} downloads`;
    if (!window.confirm(`Delete ${label}? Completed video files and partial downloads for the selected items will be removed from disk.`)) return;
    setActionError("");
    for (const item of targets) await remove(item);
    exitSelectMode();
  };

  const renderTaskCard = (item, nested = false) => {
    const paused = ["paused", "interrupted"].includes(item.status);
    const failed = statusGroup(item.status) === "failed";
    const completed = item.status === "completed";
    const isExpanded = expanded.has(item.id);
    const isSelected = selectedIds.has(item.id);
    const isUploading = backupStates[item.id] === "uploading" || item.uploading;
    const elapsed = Math.max(0, ((item.completedAt || now) - (item.startedAt || now)) / 1000);
    const bytes = item.downloadedBytes ? `${formatBytes(item.downloadedBytes)}${item.totalBytes ? ` / ${formatBytes(item.totalBytes)}` : ""}` : item.size;
    return (
      <article key={item.id} data-download-id={item.id} className={`download-card${nested ? " download-episode-card" : ""}${highlightId === item.id ? " highlighted" : ""}${isExpanded ? " expanded" : ""}${selecting && isSelected ? " is-selected" : ""}`}>
        {nested ? <span className="download-episode-number">{item.episode != null ? `E${item.episode}` : "EP"}</span> : item.posterPath ? <img src={`https://image.tmdb.org/t/p/w185${item.posterPath}`} alt="" /> : <div className="download-card-poster"><DownloadIcon size={24} /></div>}
        <div className="download-card-body">
          <div className="download-card-title">
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              {selecting && (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected ? "true" : "false"}
                  aria-label={`Select ${item.name}`}
                  className={`download-select-check${isSelected ? " is-checked" : ""}`}
                  onClick={() => toggleSelectItem(item.id)}
                >
                  {isSelected ? "✓" : ""}
                </button>
              )}
              <div style={{ minWidth: 0 }}>
                <h3 title={item.name}>{nested && item.episode != null ? item.episodeTitle || `Episode ${item.episode}` : item.name}</h3>
                <p>{isEpisodeDownload(item) ? `${item.season != null ? item.season === 0 ? "Specials" : `Season ${item.season}` : "Episode"}${item.episode != null ? ` · Episode ${item.episode}` : ""}` : "Movie"} · {item.qualityPreset === "best" || !item.qualityPreset ? "Best quality" : `${item.qualityPreset}p`}</p>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={`download-status ${statusGroup(item.status)}`}>{STATUS_LABEL[item.status] || item.status}</span>
              {item.driveFileId && (
                <span style={{
                  padding: "5px 10px",
                  borderRadius: "999px",
                  background: "rgba(0, 168, 255, 0.08)",
                  color: "#00a8ff",
                  border: "1px solid rgba(0, 168, 255, 0.15)",
                  fontSize: "10px",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.6px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6
                }}>
                  <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>
                  </svg>
                  Cloud Saved
                </span>
              )}
              {isUploading && (
                <span style={{
                  padding: "5px 10px",
                  borderRadius: "999px",
                  background: "rgba(229, 183, 9, 0.08)",
                  color: "#e5b709",
                  border: "1px solid rgba(229, 183, 9, 0.15)",
                  fontSize: "10px",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.6px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6
                }}>
                  <span className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5 }} />
                  Backing up
                </span>
              )}
            </div>
          </div>
          {!completed && <div className="download-progress"><div><span style={{ width: `${Math.max(0, Math.min(100, item.progress || 0))}%` }} /></div><strong>{Math.round(item.progress || 0)}%</strong></div>}
          <div className="download-card-meta"><span>{item.lastMessage || (completed ? (isUploading ? "Uploading file to Google Drive..." : "Ready to watch") : "Waiting…")}</span>{item.speed && <span>{item.speed}</span>}{bytes && <span>{bytes}</span>}{item.etaSeconds != null && !completed && <span>ETA {formatDuration(item.etaSeconds)}</span>}<span>{formatDuration(elapsed)} elapsed</span></div>
          {isExpanded && <div className="download-card-details">
            <div><span>Fragments</span><strong>{item.completedFragments || 0} / {item.totalFragments || "—"}</strong></div>
            <div><span>Retries</span><strong>{item.retryCount || 0}</strong></div>
            <div><span>Strategy</span><strong>{String(item.strategy || item.downloaderEngine || "Automatic").replaceAll("-", " ")}</strong></div>
            <div><span>Source</span><strong>{item.sourceHost || "Protected source"}</strong></div>
            <div><span>Started</span><strong>{formatDate(item.startedAt)}</strong></div>
            <div><span>Finished</span><strong>{formatDate(item.completedAt) || "—"}</strong></div>
            <div className="wide"><span>Destination</span><strong title={item.filePath || item.downloadPath}>{item.filePath || item.downloadPath || "—"}</strong></div>
          </div>}
          <div className="download-card-actions">
            {item.status === "downloading" && <button className="btn btn-secondary" onClick={() => pause(item)}>Pause</button>}
            {(paused || failed) && <button className="btn btn-primary" onClick={() => resume(item)}>{failed ? "Retry" : "Resume"}</button>}
            {completed && (item.filePath || item.driveFileId) && (
              <>
                <button className="btn btn-primary" disabled={isUploading} onClick={() => setLocalPlayback(item)}>
                  {item.filePath ? "Play in Orion" : "☁ Stream from Cloud"}
                </button>
                {item.filePath ? (
                  <>
                    <button className="btn btn-secondary" disabled={isUploading} onClick={() => window.electron.openPathAtTime(item.filePath, 0, item.subtitlePaths || [])}>Open externally</button>
                    <button className="btn btn-secondary" disabled={isUploading} onClick={() => window.electron.showInFolder(item.filePath)}>Show in folder</button>
                    <button className="btn btn-secondary" disabled={isUploading} onClick={() => setSubtitleDownload(item)}>Subtitles</button>
                    {googleProfile && !item.driveFileId && (
                      <button
                        className="btn btn-secondary"
                        disabled={isUploading}
                        onClick={() => backupToCloud(item)}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        {isUploading ? (
                          <>
                            <span className="spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
                            <span>☁ Backing up...</span>
                          </>
                        ) : "☁ Backup to Drive"}
                      </button>
                    )}
                    {googleProfile && item.driveFileId && (
                      <button
                        className="btn btn-secondary danger"
                        style={{ background: "rgba(229,9,20,0.08)", color: "var(--red)" }}
                        disabled={isUploading}
                        onClick={() => offloadFile(item)}
                      >
                        Offload Local File
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {googleProfile && item.driveFileId && (
                      <span style={{ fontSize: 12, color: "var(--text3)", marginLeft: 6 }}>
                        Cloud Only (Local file offloaded)
                      </span>
                    )}
                  </>
                )}
              </>
            )}
            {failed && item.logPath && <button className="btn btn-secondary" onClick={() => window.electron.openDownloadLog(item.logPath)}>Diagnostics</button>}
            <button className="btn btn-ghost" onClick={() => setExpanded((current) => { const next = new Set(current); next.has(item.id) ? next.delete(item.id) : next.add(item.id); return next; })}>{isExpanded ? "Less info" : "More info"}</button>
            <button className="btn btn-ghost danger" onClick={() => remove(item)}>{completed ? "Delete file" : item.status === "downloading" ? "Cancel" : "Remove"}</button>
          </div>
        </div>
      </article>
    );

  };

  return (
    <div className="downloads-page fade-in">
      {localPlayback && <LocalPlayer download={localPlayback} onClose={() => setLocalPlayback(null)} onHistory={onHistory} onSaveProgress={onSaveProgress} onMarkWatched={onMarkWatched} onOpenMiniPlayer={onOpenMiniPlayer} onForget={(item) => remove({ ...item, filePath: null })} />}
      {subtitleDownload && <SubtitleDownloaderModal
        dl={subtitleDownload} onClose={() => setSubtitleDownload(null)}
        onOpenSettings={(section) => onSettings?.(section)}
        onSubtitlesSaved={(subtitlePaths) => {
          onUpdateDownload?.(subtitleDownload.id, { subtitlePaths });
          setSubtitleDownload((current) => current ? { ...current, subtitlePaths } : current);
        }}
        onSubtitleDeleted={(subtitlePath) => {
          const subtitlePaths = (subtitleDownload.subtitlePaths || []).filter((item) => item.path !== subtitlePath);
          onUpdateDownload?.(subtitleDownload.id, { subtitlePaths });
          setSubtitleDownload((current) => current ? { ...current, subtitlePaths } : current);
        }}
      />}
      {showGuide && <OrionGuideModal guideId="downloads" onClose={() => setShowGuide(false)} />}
      <DesktopPageHeader
        eyebrow="Offline media"
        title="Downloads"
        subtitle="Manage active transfers and media available on this device."
        className="downloads-header"
        actions={(
          <div className="downloads-header-actions">
            {counts.active > 0 && <button className="btn btn-secondary" onClick={pauseAll}>Pause all</button>}
            {downloads.some((item) => ["paused", "interrupted"].includes(item.status)) && <button className="btn btn-secondary" onClick={resumeAll}>Resume interrupted</button>}
            {counts.failed > 0 && <button className="btn btn-secondary" onClick={retryFailed}>Retry failed</button>}
            {counts.failed > 0 && <button className="btn btn-ghost" onClick={clearFailed}>Clear failed</button>}
            {downloads.length > 0 && (
              <button
                type="button"
                className={selecting ? "btn btn-primary" : "btn btn-secondary"}
                onClick={() => (selecting ? exitSelectMode() : setSelecting(true))}
              >
                {selecting ? "Done" : "Select"}
              </button>
            )}
            <button className="btn btn-secondary" onClick={() => onSettings?.("downloads")}>Download settings</button>
            <button type="button" className="orion-guide-trigger" aria-label="Downloads Guide" title="Downloads Guide" onClick={() => setShowGuide(true)}>?</button>
          </div>
        )}
      />

      <div className="downloads-toolbar">
        <div className="downloads-tabs">
          {["all", "active", "completed", "failed"].map((value) => <button key={value} className={tab === value ? "active" : ""} onClick={() => setTab(value)}>{value[0].toUpperCase() + value.slice(1)} <span>{counts[value]}</span></button>)}
        </div>
        <div className="downloads-toolbar-controls">
          <select value={mediaFilter} onChange={(event) => setMediaFilter(event.target.value)} aria-label="Filter media type"><option value="all">All media</option><option value="movie">Movies</option><option value="tv">Series</option><option value="anime">Anime</option></select>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} aria-label="Sort downloads"><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="name">Name</option><option value="progress">Progress</option><option value="size">Size</option></select>
          <label className="downloads-search"><SearchIcon size={17} /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} onBlur={onSearchClose} placeholder="Search downloads" /></label>
        </div>
      </div>
      {selecting && (
        <div className="download-select-bar" role="region" aria-label="Download selection actions">
          <span className="download-select-bar__count">
            {selectedIds.size} selected
          </span>
          <div className="download-select-bar__actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={visibleItems.length === 0}
              onClick={() => setSelectedIds(new Set(visibleItems.map((item) => item.id)))}
            >
              Select all ({visibleItems.length})
            </button>
            {selectedIds.size > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setSelectedIds(new Set())}>
                Clear
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={selectedIds.size === 0}
              onClick={deleteSelected}
            >
              Delete selected ({selectedIds.size})
            </button>
            <button type="button" className="btn btn-ghost" onClick={exitSelectMode}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {actionError && <div className="download-error" role="alert">{actionError}</div>}

      {visible.length === 0 ? (
        <div className="downloads-empty"><span><DownloadIcon size={32} /></span><h2>{query ? "No matching downloads" : tab === "all" ? "No downloads yet" : `No ${tab} downloads`}</h2><p>{tab === "active" ? "Start playback, then use Download on a movie or episode." : tab === "completed" ? "Finished downloads will be ready for Orion playback here." : tab === "failed" ? "Failed tasks and recovery actions will appear here." : "Play a title and choose Download to build your offline library."}</p>{query && <button className="btn btn-secondary" onClick={() => setQuery("")}>Clear search</button>}</div>
      ) : (
        <div className="download-list">
          {visible.map((row) => row.kind === "series" ? <CompletedSeriesCard key={row.key} group={row}
            expanded={expandedGroups.has(row.key)} renderEpisode={renderTaskCard}
            selectable={selecting}
            selected={row.items.length > 0 && row.items.every((item) => selectedIds.has(item.id))}
            indeterminate={row.items.some((item) => selectedIds.has(item.id)) && !row.items.every((item) => selectedIds.has(item.id))}
            onToggleSelect={toggleSelectSeries}
            onToggle={() => setExpandedGroups((current) => { const next = new Set(current); next.has(row.key) ? next.delete(row.key) : next.add(row.key); return next; })}
          /> : renderTaskCard(row.item))}
        </div>
      )}
    </div>
  );
}
