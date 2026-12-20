import { storage } from "../../../services/settingsStore";
import { DEFAULT_CINEMA_SOURCE_ID, getEffectivePlayerSources } from "../sources/registry";

const STORAGE_KEY = "titleSourceAffinity";
const MAX_TITLES = 300;

function titleKey(mediaType, mediaId) {
  const id = Number(mediaId);
  return ["movie", "tv"].includes(mediaType) && Number.isSafeInteger(id) && id > 0
    ? `${mediaType}:${id}` : null;
}

function validSource(sourceId, mediaType) {
  return getEffectivePlayerSources().find(source => source.id === sourceId
    && (mediaType === "movie" ? source.media?.movie : source.media?.tv));
}

function readPreferences() {
  const value = storage.get(STORAGE_KEY);
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key, entry]) =>
    /^(movie|tv):[1-9]\d*$/.test(key) && entry && typeof entry.sourceId === "string"
      && Number.isFinite(entry.verifiedAt) && entry.verifiedAt > 0));
}

// Episodic progress remains episode-scoped; preference deliberately excludes season/episode.
export function getSavedSourcePreference(mediaType, mediaId) {
  const entry = readPreferences()[titleKey(mediaType, mediaId)];
  return validSource(entry?.sourceId, mediaType) ? entry : null;
}
export function getSavedPreferredSource(mediaType, mediaId) {
  return getSavedSourcePreference(mediaType, mediaId)?.sourceId || null;
}
export function getPreferredSource(mediaType, mediaId) {
  return getSavedPreferredSource(mediaType, mediaId) || DEFAULT_CINEMA_SOURCE_ID;
}

// Called only by the existing two-advancing-observation evidence transition.
// Failed attempts, temporary captures and automatic fallback have no write path.
export function rememberSourceAffinity(viewingKey, sourceId, verifiedAt = Date.now()) {
  const match = /^(movie|tv)_(\d+)(?:_s\d+e\d+)?$/.exec(String(viewingKey || ""));
  const key = match && titleKey(match[1], match[2]);
  if (!key || !validSource(sourceId, match[1]) || !Number.isFinite(verifiedAt) || verifiedAt <= 0) return false;
  const current = readPreferences();
  const previous = current[key];
  if (previous?.sourceId === sourceId) return true;
  const next = { ...current, [key]: { sourceId, verifiedAt } };
  const entries = Object.entries(next).sort(([, a], [, b]) => b.verifiedAt - a.verifiedAt).slice(0, MAX_TITLES);
  storage.set(STORAGE_KEY, Object.fromEntries(entries));
  return true;
}
