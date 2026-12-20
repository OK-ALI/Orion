const ACTIVE = new Set(["queued", "preflighting", "downloading", "processing", "paused", "interrupted"]);

export function downloadStatusGroup(status) {
  if (ACTIVE.has(status)) return "active";
  return status === "completed" ? "completed" : "failed";
}

export function isEpisodeDownload(item) {
  return item.mediaType === "tv" || item.mediaType === "anime";
}

export function completedSeriesKey(item) {
  const identity = item.mediaId ?? item.tmdbId;
  if (item.status !== "completed" || !isEpisodeDownload(item) || identity == null || String(identity).trim() === "") return null;
  return `${item.mediaType}:${identity}`;
}

export function seriesTitle(item) {
  return item.seriesTitle || String(item.name || "Series").replace(/\s*(?:[·–—-]\s*)?S\d+\s*E\d+\s*$/i, "").trim() || "Series";
}

export function formatDownloadBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
}

const position = (value) => value == null || value === "" || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value);
const bytes = (item) => Number(item.totalBytes || item.downloadedBytes) || 0;
const finished = (item) => item.completedAt || item.startedAt || 0;

export function completedSeasons(items) {
  const seasons = new Map();
  for (const item of items) {
    const season = position(item.season);
    if (!seasons.has(season)) seasons.set(season, []);
    seasons.get(season).push(item);
  }
  return [...seasons].map(([season, entries]) => ({
    season,
    title: season === null ? "Episodes" : season === 0 ? "Specials" : `Season ${season}`,
    items: entries.sort((a, b) => (position(a.episode) ?? Infinity) - (position(b.episode) ?? Infinity) || String(a.name).localeCompare(String(b.name))),
    bytes: entries.reduce((total, item) => total + bytes(item), 0),
  })).sort((a, b) => (a.season ?? Infinity) - (b.season ?? Infinity));
}

// Presentation only: every task and its per-episode actions retain their original identity.
export function buildDownloadRows(downloads) {
  const rows = [], groups = new Map();
  for (const item of downloads) {
    const key = completedSeriesKey(item);
    if (!key) {
      rows.push({ kind: "task", key: `task:${item.id}`, item, items: [item], name: item.name, mediaType: item.mediaType,
        status: downloadStatusGroup(item.status), bytes: bytes(item), startedAt: item.startedAt || 0, completedAt: finished(item), progress: item.progress || 0 });
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const [key, items] of groups) {
    const representative = items.reduce((latest, item) => finished(item) > finished(latest) ? item : latest);
    rows.push({ kind: "series", key, items, name: seriesTitle(representative), mediaType: representative.mediaType,
      posterPath: representative.posterPath || items.find((item) => item.posterPath)?.posterPath,
      status: "completed", bytes: items.reduce((total, item) => total + bytes(item), 0), progress: 100,
      startedAt: Math.min(...items.map((item) => item.startedAt || 0)), completedAt: finished(representative), seasons: completedSeasons(items) });
  }
  return rows;
}

export function visibleDownloadRows(rows, { tab, mediaFilter, query, sortBy }) {
  const search = query.trim().toLowerCase();
  return rows.filter((row) => (tab === "all" || row.status === tab) && (mediaFilter === "all" || row.mediaType === mediaFilter)
    && (!search || `${row.name} ${row.items.map((item) => `${item.name} ${item.sourceHost || ""}`).join(" ")}`.toLowerCase().includes(search)))
    .sort((a, b) => {
      if (sortBy === "oldest") return a.startedAt - b.startedAt;
      if (sortBy === "name") return String(a.name || "").localeCompare(String(b.name || ""));
      if (sortBy === "progress") return b.progress - a.progress;
      if (sortBy === "size") return b.bytes - a.bytes;
      return b.completedAt - a.completedAt;
    });
}
