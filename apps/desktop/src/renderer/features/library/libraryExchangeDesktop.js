export const EXCHANGE_FORMAT = "orion-library-v4.1.0";
export const EXCHANGE_MIME = "application/vnd.orion.library+json";
export const MAX_EXCHANGE_LENGTH = 2_000_000;
const MAX_RECORDS = 5000;

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isSafeId(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function sanitizeText(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1024);
  return trimmed || null;
}

function sanitizePath(value) {
  if (typeof value !== "string" || !value || value.length > 512) return null;
  if (!/^\/[A-Za-z0-9_./-]+$/.test(value) || value.startsWith("//") || value.includes("..")) return null;
  return value;
}

function parseYear(item) {
  if (Number.isInteger(item?.year) && item.year >= 1880 && item.year <= 2200) return item.year;
  const raw = String(item?.release_date || item?.first_air_date || "").slice(0, 4);
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 1880 && parsed <= 2200 ? parsed : null;
}

export function myListRecordKey(mediaType, mediaId) {
  return `${mediaType}_${mediaId}`;
}

export function buildMyListExchangeFile(items, kind = "my-list") {
  if (!Array.isArray(items)) throw new Error("Expected an array of titles.");
  const seen = new Set();
  const myList = [];
  for (const item of items) {
    const mediaType = item?.media_type === "tv" || item?.mediaType === "tv" ? "tv" : "movie";
    const rawId = item?.mediaId ?? item?.id;
    const mediaId = typeof rawId === "string" && /^[1-9]\d*$/.test(rawId) ? Number(rawId) : rawId;
    if (!isSafeId(mediaId)) continue;
    const key = myListRecordKey(mediaType, mediaId);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = sanitizeText(item?.title || item?.name) || `Title ${mediaId}`;
    const entry = {
      mediaType,
      mediaId,
      order: myList.length,
      title,
      year: parseYear(item),
      posterPath: sanitizePath(item?.posterPath ?? item?.poster_path),
      backdropPath: sanitizePath(item?.backdropPath ?? item?.backdrop_path),
    };
    if (kind === "personal-backup" && (item?.shared === true || item?.sharedFromOrion === true)) {
      entry.shared = true;
    }
    myList.push(entry);
    if (myList.length > MAX_RECORDS) throw new Error("Too many titles for one exchange file.");
  }

  // Recommendations never include private viewing history, progress, or source affinity.
  const payload = {
    format: EXCHANGE_FORMAT,
    kind: kind === "personal-backup" ? "personal-backup" : "my-list",
    myList,
    watched: [],
    history: [],
    progress: [],
    affinity: [],
  };
  const text = JSON.stringify(payload);
  if (new TextEncoder().encode(text).length > MAX_EXCHANGE_LENGTH) {
    throw new Error("Exchange file exceeds the 2 MB size limit.");
  }
  return { payload, text, count: myList.length };
}

export function decodeMyListExchangeFile(text) {
  if (typeof text !== "string" || !text.length || new TextEncoder().encode(text).length > MAX_EXCHANGE_LENGTH) {
    throw new Error("This Orion file is empty or larger than 2 MB.");
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!isPlainObject(raw) || raw.format !== EXCHANGE_FORMAT || (raw.kind !== "my-list" && raw.kind !== "personal-backup")) {
    throw new Error("This file is not a supported Orion Library file.");
  }
  if (!Array.isArray(raw.myList) || raw.myList.length > MAX_RECORDS) {
    throw new Error("This Orion file has an invalid title list.");
  }
  const seen = new Set();
  const items = [];
  for (const entry of raw.myList) {
    if (!isPlainObject(entry)) throw new Error("This Orion file contains an invalid title entry.");
    const mediaType = entry.mediaType;
    if (mediaType !== "movie" && mediaType !== "tv") throw new Error("Invalid media type in Orion file.");
    const mediaId = entry.mediaId;
    if (!isSafeId(mediaId)) throw new Error("Invalid title ID in Orion file.");
    const key = myListRecordKey(mediaType, mediaId);
    if (seen.has(key)) throw new Error("Duplicate title entry in Orion file.");
    seen.add(key);
    const title = sanitizeText(entry.title);
    if (!title) throw new Error("Missing title name in Orion file.");
    const posterPath = entry.posterPath === null || entry.posterPath === undefined ? null : sanitizePath(entry.posterPath);
    const backdropPath = entry.backdropPath === null || entry.backdropPath === undefined ? null : sanitizePath(entry.backdropPath);
    items.push({
      id: mediaId,
      media_type: mediaType,
      title,
      name: mediaType === "tv" ? title : undefined,
      year: Number.isInteger(entry.year) ? entry.year : null,
      release_date: mediaType === "movie" && Number.isInteger(entry.year) ? `${entry.year}-01-01` : undefined,
      first_air_date: mediaType === "tv" && Number.isInteger(entry.year) ? `${entry.year}-01-01` : undefined,
      poster_path: posterPath,
      backdrop_path: backdropPath,
      sharedFromOrion: true,
    });
  }
  return { format: raw.format, kind: raw.kind, items };
}

export function exchangeFilename(count, firstTitle = "", date = new Date()) {
  const base = count === 1 && firstTitle
    ? firstTitle
    : `Orion - My List (${count} ${count === 1 ? "Title" : "Titles"})`;
  const clean = base
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || `Orion-Library-${date.toISOString().slice(0, 10)}`;
  return `${clean}.orion.json`;
}
