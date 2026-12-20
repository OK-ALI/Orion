import type { TmdbMediaItem, TmdbPaginatedResponse } from '@orion/shared/types';
import { tmdbFetch } from '@orion/shared/api';
import type { TmdbTrailerVideo } from '../trailers/trailerCandidateService';
import type { GlimpseFilters } from './glimpseBrowse';
import { deterministicShuffle } from './glimpseIntelligence';

export interface GlimpseSceneChannel {
  id: string;
  name: string;
  channelId: string;
  region: 'hollywood' | 'bollywood' | 'asian';
  language: string;
  anime?: boolean;
  defaultKind: 'scene' | 'clip';
}

export interface GlimpseRssEntry {
  videoKey: string;
  rawTitle: string;
  inferredTitle: string;
  candidateTitles: string[];
  inferredYear: string | null;
  channelName: string;
  channelId: string;
  language: string;
  anime: boolean;
  publishedAt: string | null;
}

/**
 * Verified public YouTube scene/clip channels whose official RSS feeds
 * (https://www.youtube.com/feeds/videos.xml?channel_id=...) require no API key.
 */
export const GLIMPSE_SCENE_CHANNELS: readonly GlimpseSceneChannel[] = Object.freeze([
  { id: 'movieclips', name: 'Movieclips', channelId: 'UC3gNmTGu-TTbFPpfSs5kNkg', region: 'hollywood', language: 'en', defaultKind: 'scene' },
  { id: 'boxoffice-scenes', name: 'Boxoffice Movie Scenes', channelId: 'UCfk4Df9QxO267wlFbStSyAw', region: 'hollywood', language: 'en', defaultKind: 'scene' },
  { id: 'flashback-fm', name: 'Flashback FM', channelId: 'UC-GAhNmY6bkuuRPUSaRI_oQ', region: 'hollywood', language: 'en', defaultKind: 'scene' },
  { id: 'shemaroo-comedy', name: 'Shemaroo Comedy', channelId: 'UC0PKLLmL8pIJLjOI1gBH_pA', region: 'bollywood', language: 'hi', defaultKind: 'scene' },
  { id: 'yrf', name: 'YRF', channelId: 'UCbTLwN10NoCU4WDzLf1JMOA', region: 'bollywood', language: 'hi', defaultKind: 'clip' },
  { id: 'dharma', name: 'Dharma Productions', channelId: 'UCKQKIY2YlI4L5QVg7hhfjrQ', region: 'bollywood', language: 'hi', defaultKind: 'clip' },
  { id: 'red-chillies', name: 'Red Chillies Entertainment', channelId: 'UCjJKg01HAP01xCLVhDmnLhw', region: 'bollywood', language: 'hi', defaultKind: 'clip' },
  { id: 'gkids', name: 'GKIDS Films', channelId: 'UCb9ME2w6Y_4jChUVlWdltVg', region: 'asian', language: 'en', anime: true, defaultKind: 'clip' },
  { id: 'crunchyroll', name: 'Crunchyroll Collection', channelId: 'UC6pGDc4bFGD1_36IKv3FnYg', region: 'asian', language: 'ja', anime: true, defaultKind: 'clip' },
]);

const SKIP_RSS_TITLE = /\b(#shorts?|jukebox|full audio|lyrical|lyric video|video song|full song|making of|behind the scenes|interview|podcast|soundtrack|ost|live stream|premiere)\b/i;
const GENERIC_SEGMENT = /\b(non[- ]?stop|back to back|best of|top \d+|superhit|hilarious|funny scenes?|comedy scenes?|best scenes?|iconic scenes?|movieclips|shemaroo|boxoffice|flashback fm|joblo|gkids|crunchyroll|dharma|red chillies|yrf|official|compilation)\b/i;

const SESSION_CACHE_TTL_MS = 10 * 60 * 1000;
const channelCache = new Map<string, { fetchedAt: number; entries: GlimpseRssEntry[] }>();
const titleVideosMap = new Map<string, TmdbTrailerVideo[]>();

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function extractTag(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return match ? decodeXmlEntities(match[1]!.trim()) : null;
}

function cleanSegmentTitle(segment: string): string | null {
  const cleaned = segment
    .replace(/#[A-Za-z0-9_]+/g, '')
    .replace(/\((19|20)\d{2}\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+(part|ep\.?|episode|season|cour|vol\.?)\s*\d+.*$/i, '')
    .replace(/\b(official|hd|4k|uhd|full movie|movie clip|clip|scene|comedy|promo|teaser|trailer|highlights?|compilation)\b\s*$/i, '')
    .replace(/\b(from|feat\.?|ft\.?)\b.*$/i, '')
    .replace(/["""'']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 64) return null;
  // Skip cast lists like "Akshay Kumar, Suniel Shetty, Paresh Rawal"
  if ((cleaned.match(/,/g) || []).length >= 2) return null;
  if (/^\d+$/.test(cleaned)) return null;
  return cleaned;
}

export function inferCandidateTitlesFromClipName(rawTitle: string): { titles: string[]; year: string | null } | null {
  const normalized = rawTitle.replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length < 3 || SKIP_RSS_TITLE.test(normalized)) return null;
  const yearMatch = /\((19|20)\d{2}\)/.exec(normalized);
  const year = yearMatch ? yearMatch[0]!.slice(1, 5) : null;
  const segments = normalized.split(/\s*[|–—•]\s*|\s+-\s+|\s*:\s*/);
  const scored: Array<{ title: string; score: number }> = [];
  const seen = new Set<string>();
  segments.forEach((rawSeg, index) => {
    const title = cleanSegmentTitle(rawSeg);
    if (!title) return;
    const key = title.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (GENERIC_SEGMENT.test(title)) return;
    let score = 0;
    const wordCount = title.split(/\s+/).length;
    if (wordCount <= 4) score += 4;
    else if (wordCount <= 6) score += 2;
    else score -= 3;
    // Movieclips usually puts title first; Shemaroo often puts title in segment 1 or 2.
    if (index === 0) score += 2;
    if (index === 1) score += 1.5;
    if (/\b(ki|ke|ka|ne|ko|se|mein|hai|jab|wala|wali)\b/i.test(title) && wordCount >= 5) score -= 4;
    if (title.includes(',')) score -= 3;
    scored.push({ title, score });
  });
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  return { titles: scored.slice(0, 3).map(s => s.title), year };
}

export function inferTitleFromClipName(rawTitle: string): { title: string; year: string | null } | null {
  const result = inferCandidateTitlesFromClipName(rawTitle);
  if (!result || !result.titles.length) return null;
  return { title: result.titles[0]!, year: result.year };
}

export function parseYouTubeChannelFeedXml(xml: string, channel: GlimpseSceneChannel): GlimpseRssEntry[] {
  if (!xml || typeof xml !== 'string') return [];
  const entries: GlimpseRssEntry[] = [];
  const entryMatches = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  for (const block of entryMatches.slice(0, 15)) {
    const videoId = extractTag(block, 'yt:videoId');
    const rawTitle = extractTag(block, 'title');
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || !rawTitle) continue;
    const inferred = inferCandidateTitlesFromClipName(rawTitle);
    if (!inferred) continue;
    entries.push({
      videoKey: videoId,
      rawTitle,
      inferredTitle: inferred.titles[0]!,
      candidateTitles: inferred.titles,
      inferredYear: inferred.year,
      channelName: channel.name,
      channelId: channel.channelId,
      language: channel.language,
      anime: channel.anime === true,
      publishedAt: extractTag(block, 'published'),
    });
  }
  return entries;
}

export function selectSceneChannels(filters: GlimpseFilters, seed: number, maxChannels = 3): GlimpseSceneChannel[] {
  if (filters.channel && filters.channel !== 'all') {
    const exact = GLIMPSE_SCENE_CHANNELS.find(channel => channel.id === filters.channel);
    return exact ? [exact] : [];
  }
  let candidates = GLIMPSE_SCENE_CHANNELS.filter(channel => {
    if (filters.type === 'anime') return channel.anime === true;
    if (filters.region !== 'all') return channel.region === filters.region;
    return true;
  });
  if (!candidates.length) return [];
  return deterministicShuffle(candidates, seed).slice(0, Math.max(1, maxChannels));
}

export function rssEntryToTrailerVideo(entry: GlimpseRssEntry): TmdbTrailerVideo & { channel?: string } {
  return {
    id: `rss:${entry.videoKey}`,
    site: 'YouTube',
    key: entry.videoKey,
    name: `${entry.rawTitle} · ${entry.channelName}`,
    type: 'Clip',
    iso_639_1: entry.language,
    published_at: entry.publishedAt || undefined,
    official: false,
    channel: entry.channelName,
  } as TmdbTrailerVideo & { channel?: string };
}

export function registerRssVideosForTitle(mediaType: 'movie' | 'tv', tmdbId: number, entry: GlimpseRssEntry) {
  const key = `${mediaType}:${tmdbId}`;
  const existing = titleVideosMap.get(key) || [];
  if (existing.some(video => video.key === entry.videoKey)) return;
  titleVideosMap.set(key, [...existing.slice(-7), rssEntryToTrailerVideo(entry)]);
}

export function getRssVideosForTitle(mediaType: 'movie' | 'tv', tmdbId: number): TmdbTrailerVideo[] {
  return titleVideosMap.get(`${mediaType}:${tmdbId}`) || [];
}

export function clearGlimpseRssCaches() {
  channelCache.clear();
  titleVideosMap.clear();
}

export async function fetchGlimpseChannelFeed(
  channel: GlimpseSceneChannel,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<GlimpseRssEntry[]> {
  const cached = channelCache.get(channel.channelId);
  if (cached && Date.now() - cached.fetchedAt < SESSION_CACHE_TTL_MS) return cached.entries;
  if (signal.aborted) return [];
  const timeoutController = new AbortController();
  const onAbort = () => timeoutController.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => timeoutController.abort(), 5000);
  try {
    const response = await fetchFn(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel.channelId)}`,
      { signal: timeoutController.signal, headers: { Accept: 'application/atom+xml,application/xml,text/xml' } },
    );
    if (!response.ok) return [];
    const xml = await response.text();
    const entries = parseYouTubeChannelFeedXml(xml, channel);
    channelCache.set(channel.channelId, { fetchedAt: Date.now(), entries });
    return entries;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

export async function fetchRssSceneTitles(
  filters: GlimpseFilters,
  seed: number,
  signal: AbortSignal,
  options?: {
    maxTitles?: number;
    fetchFn?: typeof fetch;
    searchFn?: (query: string, type: 'movie' | 'tv', signal: AbortSignal) => Promise<TmdbPaginatedResponse>;
  },
): Promise<TmdbMediaItem[]> {
  const channels = selectSceneChannels(filters, seed, 3);
  if (!channels.length || signal.aborted) return [];
  const fetchFn = options?.fetchFn || fetch;
  const searchFn = options?.searchFn || ((query, type, sig) =>
    tmdbFetch<TmdbPaginatedResponse>(`/search/${type}?query=${encodeURIComponent(query)}&include_adult=false&page=1`, { signal: sig }));

  const feedBatches = await Promise.all(channels.map(channel => fetchGlimpseChannelFeed(channel, signal, fetchFn)));
  if (signal.aborted) return [];
  const flat = deterministicShuffle(feedBatches.flat(), seed);
  const isFocusedHub = Boolean(filters.channel && filters.channel !== 'all');
  const maxTitles = Math.max(1, Math.min(isFocusedHub ? 15 : 6, options?.maxTitles ?? (isFocusedHub ? 15 : 4)));
  const resolved: TmdbMediaItem[] = [];
  const seenVideos = new Set<string>();

  for (const entry of flat) {
    if (resolved.length >= maxTitles || signal.aborted) break;
    if (seenVideos.has(entry.videoKey)) continue;
    const searchType: 'movie' | 'tv' = filters.type === 'tv' ? 'tv' : entry.anime ? 'tv' : 'movie';
    const guesses = entry.candidateTitles?.length ? entry.candidateTitles : [entry.inferredTitle];
    for (const guess of guesses) {
      if (signal.aborted) break;
      const normTitle = guess.toLowerCase();
      try {
        const typesToTry: Array<'movie' | 'tv'> = entry.anime && filters.type === 'all' ? ['tv', 'movie'] : [searchType];
        let matched: { item: TmdbMediaItem; type: 'movie' | 'tv' } | null = null;
        for (const t of typesToTry) {
          const response = await searchFn(guess, t, signal);
          const candidate = (response.results || []).find(item => {
            if (!Number.isSafeInteger(item.id) || item.id <= 0) return false;
            const candidateTitle = String(item.title || item.name || '').toLowerCase();
            if (!candidateTitle) return false;
            if (entry.inferredYear) {
              const itemYear = String(item.release_date || item.first_air_date || '').slice(0, 4);
              if (itemYear && Math.abs(Number(itemYear) - Number(entry.inferredYear)) > 1) return false;
            }
            return candidateTitle === normTitle || candidateTitle.includes(normTitle) || normTitle.includes(candidateTitle);
          });
          if (candidate) { matched = { item: candidate, type: t }; break; }
        }
        if (matched) {
          registerRssVideosForTitle(matched.type, Number(matched.item.id), entry);
          seenVideos.add(entry.videoKey);
          resolved.push({ ...matched.item, media_type: matched.type });
          break;
        }
      } catch {
        if (signal.aborted) break;
      }
    }
  }
  return resolved;
}
