import { mmkvStorageAdapter } from '../../services/storageAdapter';
import type { GlimpseReel } from './glimpseModel';

export type GlimpseClipMix = 'scenes_first' | 'balanced';
export type GlimpseSourceKind = 'scene' | 'clip' | 'teaser' | 'featurette' | 'trailer';

export interface GlimpseTasteProfile {
  genreWeights: Record<number, number>;
  mediaTypeWeights: Record<'movie' | 'tv', number>;
  animeWeight: number;
  languageWeights: Record<string, number>;
  countryWeights: Record<string, number>;
  savedTitleKeys: Set<string>;
  watchedTitleKeys: Set<string>;
  topGenreIds: number[];
  signalCount: number;
}

export interface GlimpseSessionSignals {
  skippedIds: Set<string>;
  skippedGenres: Record<number, number>;
  engagedGenres: Record<number, number>;
  viewedTitleKeys: Set<string>;
  seed: number;
}

const DEAD_CLIPS_KEY = 'orion.glimpse.deadClips.v1';
const MAX_DEAD_CLIPS = 128;

const GENRE_LABELS: Readonly<Record<number, string>> = Object.freeze({
  12: 'Adventure',
  14: 'Fantasy',
  16: 'Animation',
  18: 'Drama',
  27: 'Horror',
  28: 'Action',
  35: 'Comedy',
  36: 'History',
  37: 'Western',
  53: 'Thriller',
  80: 'Crime',
  99: 'Documentary',
  878: 'Sci-Fi',
  9648: 'Mystery',
  10749: 'Romance',
  10751: 'Family',
  10752: 'War',
  10759: 'Action',
  10762: 'Kids',
  10765: 'Sci-Fi',
  10768: 'War',
});

const KNOWN_SCENE_CHANNELS = [
  'movieclips',
  'boxoffice movie scenes',
  'flashback fm',
  'shemaroo comedy',
  'joblo movie clips',
  'well go usa',
  'gkids',
];

const SCENE_KEYWORDS = /\b(scene|fight|chase|escape|ending|opening|comedy|funny|moment|showdown|battle|duel|monologue|dialogue|best part|iconic)\b/i;
const TRAILER_KEYWORDS = /\b(official trailer|main trailer|final trailer|red band trailer|full trailer|theatrical trailer|tv spot|trailer)\b/i;
const TEASER_KEYWORDS = /\b(teaser trailer|official teaser|teaser|first look|promo)\b/i;
const FEATURETTE_KEYWORDS = /\b(featurette|behind the scenes|making of|interview|breakdown|cast talks)\b/i;

export function createGlimpseSessionSeed(): number {
  return ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1;
}

export function createGlimpseSessionSignals(seed = createGlimpseSessionSeed()): GlimpseSessionSignals {
  return {
    skippedIds: new Set<string>(),
    skippedGenres: {},
    engagedGenres: {},
    viewedTitleKeys: new Set<string>(),
    seed,
  };
}

export function glimpseTitleKey(reel: Pick<GlimpseReel, 'media'>): string {
  return `${reel.media.mediaType}:${reel.media.tmdbId}`;
}

export function classifyGlimpseClipKind(videoType: string, clipTitle: string, channel?: string | null): GlimpseSourceKind {
  const type = (videoType || '').trim().toLowerCase();
  const title = (clipTitle || '').trim();
  const ch = (channel || '').trim().toLowerCase();

  if (TEASER_KEYWORDS.test(title) && !SCENE_KEYWORDS.test(title)) return 'teaser';
  if (TRAILER_KEYWORDS.test(title) && !SCENE_KEYWORDS.test(title)) return 'trailer';
  if (FEATURETTE_KEYWORDS.test(title) && !SCENE_KEYWORDS.test(title)) return 'featurette';

  if (type === 'clip') {
    if (SCENE_KEYWORDS.test(title) || KNOWN_SCENE_CHANNELS.some(name => ch.includes(name))) return 'scene';
    return 'clip';
  }
  if (type === 'teaser') return 'teaser';
  if (type === 'promo') return 'teaser';
  if (type === 'featurette' || type === 'behind the scenes') return 'featurette';
  if (type === 'trailer') return 'trailer';
  if (SCENE_KEYWORDS.test(title) || KNOWN_SCENE_CHANNELS.some(name => ch.includes(name))) return 'scene';
  return 'clip';
}

export function sourceKindLabel(kind?: GlimpseSourceKind, fallbackType?: string): string {
  if (kind === 'scene') return 'SCENE';
  if (kind === 'clip') return 'CLIP';
  if (kind === 'teaser') return 'TEASER';
  if (kind === 'featurette') return 'FEATURETTE';
  if (kind === 'trailer') return 'TRAILER';
  return (fallbackType || 'CLIP').toUpperCase();
}

export function readDeadGlimpseClips(): Set<string> {
  try {
    const raw = mmkvStorageAdapter.get(DEAD_CLIPS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((key): key is string => typeof key === 'string' && /^[A-Za-z0-9_-]{11}$/.test(key)).slice(-MAX_DEAD_CLIPS));
  } catch {
    return new Set();
  }
}

export function recordDeadGlimpseClip(videoKey: string): Set<string> {
  const current = readDeadGlimpseClips();
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoKey)) return current;
  current.delete(videoKey);
  current.add(videoKey);
  const bounded = [...current].slice(-MAX_DEAD_CLIPS);
  try {
    mmkvStorageAdapter.set(DEAD_CLIPS_KEY, JSON.stringify(bounded));
  } catch {
    // Non-fatal: in-memory skipping still applies for this session.
  }
  return new Set(bounded);
}

function addWeight(map: Record<string, number>, key: string | null | undefined, delta: number) {
  if (!key) return;
  map[key] = (map[key] || 0) + delta;
}

function addGenreWeight(map: Record<number, number>, genreId: unknown, delta: number) {
  if (typeof genreId !== 'number' || !Number.isSafeInteger(genreId) || genreId <= 0) return;
  map[genreId] = (map[genreId] || 0) + delta;
}

export function readLocalLibrarySignals(): { saved: Record<string, any>; watched: Record<string, any> } {
  const parseObject = (key: string): Record<string, any> => {
    try {
      const raw = mmkvStorageAdapter.get(key);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  return { saved: parseObject('saved'), watched: parseObject('watched') };
}

function libraryItemKey(item: any): string | null {
  const id = Number(item?.id);
  const type = item?.media_type === 'tv' || (!item?.media_type && (item?.first_air_date || item?.name)) ? 'tv' : item?.media_type === 'movie' || (!item?.media_type && item?.title) ? 'movie' : null;
  if (!Number.isSafeInteger(id) || id <= 0 || !type) return null;
  return `${type}:${id}`;
}

export function buildGlimpseTasteProfile(input: {
  likedReels: readonly GlimpseReel[];
  librarySaved?: Record<string, any> | null;
  libraryWatched?: Record<string, any> | null;
  useLibrary: boolean;
}): GlimpseTasteProfile {
  const genreWeights: Record<number, number> = {};
  const mediaTypeWeights: Record<'movie' | 'tv', number> = { movie: 0, tv: 0 };
  let animeWeight = 0;
  const languageWeights: Record<string, number> = {};
  const countryWeights: Record<string, number> = {};
  const savedTitleKeys = new Set<string>();
  const watchedTitleKeys = new Set<string>();
  let signalCount = 0;

  for (const reel of input.likedReels) {
    signalCount++;
    mediaTypeWeights[reel.media.mediaType] += 3;
    if (reel.media.isAnime) animeWeight += 3;
    for (const gid of reel.catalog?.genreIds || []) addGenreWeight(genreWeights, gid, 3);
    addWeight(languageWeights, reel.catalog?.originalLanguage, 2);
    for (const cc of reel.catalog?.originCountries || []) addWeight(countryWeights, cc, 1.5);
  }

  if (input.useLibrary) {
    for (const item of Object.values(input.librarySaved || {})) {
      const key = libraryItemKey(item);
      if (!key) continue;
      savedTitleKeys.add(key);
      signalCount++;
      const type = key.startsWith('tv:') ? 'tv' : 'movie';
      mediaTypeWeights[type] += 1.5;
      for (const gid of Array.isArray(item?.genre_ids) ? item.genre_ids : []) addGenreWeight(genreWeights, gid, 1.5);
      addWeight(languageWeights, typeof item?.original_language === 'string' ? item.original_language : null, 1);
    }
    for (const [rawKey, item] of Object.entries(input.libraryWatched || {})) {
      // Only treat whole-title watched entries as title suppression (skip Orion episode records).
      if (/^tv_\d+_episode_/.test(rawKey)) continue;
      if (item && typeof item === 'object' && (item.is_episode || item.isEpisode || item.series_id != null || item.seriesId != null)) continue;
      const rawMatch = /^(movie|tv)[:_]([1-9]\d*)$/.exec(rawKey);
      const key = libraryItemKey(item) || (rawMatch ? `${rawMatch[1]}:${rawMatch[2]}` : null);
      if (!key) continue;
      watchedTitleKeys.add(key);
      for (const gid of Array.isArray(item?.genre_ids) ? item.genre_ids : []) addGenreWeight(genreWeights, gid, 0.5);
    }
  }

  const topGenreIds = Object.entries(genreWeights)
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
    .slice(0, 3)
    .map(([id]) => Number(id));

  return {
    genreWeights,
    mediaTypeWeights,
    animeWeight,
    languageWeights,
    countryWeights,
    savedTitleKeys,
    watchedTitleKeys,
    topGenreIds,
    signalCount,
  };
}

export function deterministicShuffle<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = (seed >>> 0) || 0x9e3779b9;
  for (let i = result.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

function stableHash(value: string, seed: number): number {
  let hash = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function clipMixBonus(reel: GlimpseReel, mix: GlimpseClipMix): number {
  const kind = reel.sourceKind || classifyGlimpseClipKind(reel.video.type, reel.clipTitle, reel.channel);
  const officialPenalty = reel.official === true ? -1.5 : 0;
  if (mix === 'scenes_first') {
    if (kind === 'scene') return 14 + (reel.official === false ? 2 : 0);
    if (kind === 'clip') return 10 + (reel.official === false ? 1.5 : 0);
    if (kind === 'teaser') return 3 + officialPenalty;
    if (kind === 'featurette') return 2;
    return -4 + officialPenalty;
  }
  if (kind === 'scene') return 5;
  if (kind === 'clip') return 4;
  if (kind === 'teaser') return 2;
  if (kind === 'featurette') return 1;
  return 0;
}

function scoreReel(
  reel: GlimpseReel,
  profile: GlimpseTasteProfile,
  session: GlimpseSessionSignals,
  clipMix: GlimpseClipMix,
): { score: number; tasteScore: number; reason?: string } {
  const tKey = glimpseTitleKey(reel);
  const mixScore = clipMixBonus(reel, clipMix);
  let tasteScore = 0;
  let reason: string | undefined;

  if (profile.savedTitleKeys.has(tKey)) {
    tasteScore += 8;
    reason = 'On your Watchlist';
  }
  if (profile.watchedTitleKeys.has(tKey)) {
    tasteScore -= 12;
  }

  let genreMatch = 0;
  let bestGenreId = -1;
  let bestGenreWeight = 0;
  for (const gid of reel.catalog?.genreIds || []) {
    const weight = profile.genreWeights[gid] || 0;
    genreMatch += weight;
    if (weight > bestGenreWeight) {
      bestGenreWeight = weight;
      bestGenreId = gid;
    }
    tasteScore += (session.engagedGenres[gid] || 0) * 1.2;
    tasteScore -= (session.skippedGenres[gid] || 0) * 1.5;
  }
  if (genreMatch > 0) {
    const capped = Math.min(10, genreMatch * 1.1);
    tasteScore += capped;
    if (!reason && genreMatch >= 3) {
      const label = GENRE_LABELS[bestGenreId];
      reason = label ? `Because you like ${label}` : 'Similar to your Likes';
    }
  }

  const typeAffinity = profile.mediaTypeWeights[reel.media.mediaType] || 0;
  if (typeAffinity > 0) tasteScore += Math.min(3, typeAffinity * 0.35);
  if (reel.media.isAnime && profile.animeWeight > 0) {
    tasteScore += Math.min(4, profile.animeWeight * 0.6);
    if (!reason) reason = 'Because you like Anime';
  }

  const lang = reel.catalog?.originalLanguage;
  if (lang && profile.languageWeights[lang]) {
    tasteScore += Math.min(3, profile.languageWeights[lang] * 0.6);
  }
  for (const cc of reel.catalog?.originCountries || []) {
    if (profile.countryWeights[cc]) tasteScore += Math.min(2, profile.countryWeights[cc] * 0.4);
  }

  if (session.skippedIds.has(reel.id)) tasteScore -= 18;
  // Subtle deterministic tie-breaker per session so the same order doesn't repeat rigidly.
  const jitter = (stableHash(reel.id, session.seed) % 100) / 100;
  return { score: mixScore + tasteScore + jitter, tasteScore, reason };
}

/**
 * Pure on-device ranker with streak prevention and periodic wildcard diversity.
 * Callers pass only the upcoming slice (or pass all reels into GlimpseFeedOrder,
 * which preserves the already-viewed prefix untouched).
 */
export function rankGlimpseReelsIntelligent(input: {
  reels: readonly GlimpseReel[];
  profile: GlimpseTasteProfile;
  session: GlimpseSessionSignals;
  smartRecommendations: boolean;
  clipMix: GlimpseClipMix;
  isSearch?: boolean;
}): GlimpseReel[] {
  const { reels, profile, session, smartRecommendations, clipMix, isSearch = false } = input;
  if (!smartRecommendations || isSearch || reels.length <= 1) {
    return reels.map(reel => ({
      ...reel,
      sourceKind: reel.sourceKind || classifyGlimpseClipKind(reel.video.type, reel.clipTitle, reel.channel),
    }));
  }

  const pool = reels.map((reel, originalIndex) => {
    const sourceKind = reel.sourceKind || classifyGlimpseClipKind(reel.video.type, reel.clipTitle, reel.channel);
    const enriched: GlimpseReel = { ...reel, sourceKind };
    const scored = scoreReel(enriched, profile, session, clipMix);
    return { reel: enriched, originalIndex, ...scored };
  });

  const result: GlimpseReel[] = [];
  const used = new Set<number>();
  let lastTitleKey = '';
  let recentGenres: number[] = [];
  let consecutiveTrailers = 0;

  while (result.length < pool.length) {
    const slot = result.length;
    const isWildcardSlot = profile.signalCount > 0 && slot > 0 && slot % 5 === 4;
    let bestIdx = -1;
    let bestAdjusted = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      if (used.has(i)) continue;
      const entry = pool[i]!;
      let adjusted = entry.score;
      const tKey = glimpseTitleKey(entry.reel);
      const primaryGenre = entry.reel.catalog?.genreIds?.[0] ?? -1;

      if (tKey === lastTitleKey) adjusted -= 20;
      if (primaryGenre > 0 && recentGenres.length >= 2 && recentGenres.every(g => g === primaryGenre)) {
        adjusted -= 6;
      }
      if (clipMix === 'scenes_first' && entry.reel.sourceKind === 'trailer' && consecutiveTrailers >= 1) {
        adjusted -= 10;
      }
      if (isWildcardSlot && entry.tasteScore <= 0 && !profile.watchedTitleKeys.has(tKey)) {
        adjusted += 8;
      }

      if (adjusted > bestAdjusted || (adjusted === bestAdjusted && entry.originalIndex < (pool[bestIdx]?.originalIndex ?? Infinity))) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) break;
    used.add(bestIdx);
    const chosen = pool[bestIdx]!;
    const finalReason = isWildcardSlot && !chosen.reason && chosen.tasteScore <= 0
      ? 'Fresh pick'
      : chosen.reason;
    result.push(finalReason ? { ...chosen.reel, reason: finalReason } : { ...chosen.reel, reason: undefined });
    lastTitleKey = glimpseTitleKey(chosen.reel);
    const primaryGenre = chosen.reel.catalog?.genreIds?.[0] ?? -1;
    if (primaryGenre > 0) recentGenres = [...recentGenres.slice(-1), primaryGenre];
    else recentGenres = [];
    consecutiveTrailers = chosen.reel.sourceKind === 'trailer' ? consecutiveTrailers + 1 : 0;
  }

  return result;
}
