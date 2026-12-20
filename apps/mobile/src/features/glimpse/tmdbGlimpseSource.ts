import { mmkvStorageAdapter } from '../../services/storageAdapter';
import { isAnimeContent, tmdbFetch } from '@orion/shared/api';
import type { TmdbMediaItem, TmdbPaginatedResponse } from '@orion/shared/types';
import { normalizeTrailerCandidates, type TmdbTrailerVideo } from '../trailers/trailerCandidateService';
import { getRegionQueryParams } from '../discover/discoverCatalog';
import { type GlimpseFilters } from './glimpseBrowse';
import { classifyGlimpseSeries, GLIMPSE_SOAP_GENRE, type GlimpseSeriesDetails } from './glimpseSeriesFormat';
import { glimpseReelId, type GlimpseCatalog, type GlimpseReel, type GlimpseVideoSource } from './glimpseModel';

import { createGlimpseCatalogPager } from './glimpseCatalogPager';
import { glimpseSearchRelevance } from './glimpseSearch';
import { curatedGlimpseVideos, withGlimpseCuratedTitles } from './glimpseCuratedScenes';
import { classifyGlimpseClipKind, type GlimpseSourceKind } from './glimpseIntelligence';
import { fetchRssSceneTitles, getRssVideosForTitle } from './glimpseSceneChannels';

export interface GlimpseCatalogOptions {
  rotationSeed?: number;
  topGenreIds?: readonly number[];
  enableRss?: boolean;
}

/** Fresh per-screen pagination consumes the existing catalog request interface. */
export function createGlimpseCatalog(filters: GlimpseFilters, query: string, options?: GlimpseCatalogOptions): GlimpseCatalog {
  const search = query.trim().slice(0, 120);
  const focusedHub = filters.channel && filters.channel !== 'all' ? filters.channel : null;
  if (focusedHub && !search) {
    let loaded = false;
    return {
      async page(page, signal) {
        if (page !== 1 || loaded || signal.aborted) return { items: [], hasMore: false };
        loaded = true;
        const items = await fetchRssSceneTitles(filters, options?.rotationSeed ?? 1, signal, { maxTitles: 15 }).catch(() => []);
        return { items, hasMore: false };
      },
    };
  }
  const filtered = filters.type !== 'all' || filters.genre || filters.region !== 'all' || filters.year || filters.rating !== '0';
  const types: Array<'movie' | 'tv'> = filters.genre ? [filters.genre.type]
    : filters.type === 'movie' ? ['movie'] : filters.type === 'tv' ? ['tv'] : ['movie', 'tv'];
  const { countryParam, languageParam } = getRegionQueryParams(filters.region, filters.subfilter || 'all');
  const tasteGenre = !search && !filtered && options?.topGenreIds?.length ? options.topGenreIds[0] : undefined;
  const catalog = createGlimpseCatalogPager(types, (type, page, signal) => {
    const genre = filters.type === 'anime' ? '&with_genres=16' + (filters.region === 'all' ? '&with_origin_country=JP' : '') : filters.genre ? '&with_genres=' + filters.genre.id : '';
    const year = filters.year ? '&' + (type === 'movie' ? 'primary_release_year' : 'first_air_date_year') + '=' + filters.year : '';
    const useTasteSeed = Boolean(tasteGenre && page >= 2 && page % 2 === 0);
    const url = search ? '/search/' + type + '?query=' + encodeURIComponent(search) + '&include_adult=false&page=' + page
      : useTasteSeed ? '/discover/' + type + '?sort_by=popularity.desc&include_adult=false&with_genres=' + tasteGenre + '&vote_count.gte=50&page=' + Math.max(1, Math.floor(page / 2))
      : !filtered ? '/trending/' + type + '/week?page=' + page
      : '/discover/' + type + '?sort_by=popularity.desc&include_adult=false' + countryParam + languageParam + genre + year
        + (type === 'tv' && filters.region === 'bollywood' ? '&without_genres=' + GLIMPSE_SOAP_GENRE : '')
        + '&vote_average.gte=' + filters.rating + '&page=' + page;
    return tmdbFetch<TmdbPaginatedResponse>(url, { signal });
  }, (a, b) => (search ? glimpseSearchRelevance([a.title || a.name || '', a.original_title || a.original_name || ''], search)
    - glimpseSearchRelevance([b.title || b.name || '', b.original_title || b.original_name || ''], search) : 0)
    || (b.popularity || 0) - (a.popularity || 0));
  const curated = withGlimpseCuratedTitles(catalog, filters, search, options?.rotationSeed);
  if (!options?.enableRss || search) return curated;
  let rssMerged = false;
  return {
    async page(page, signal) {
      const base = await curated.page(page, signal);
      if (page !== 1 || rssMerged || signal.aborted) return base;
      rssMerged = true;
      const rssItems = await fetchRssSceneTitles(filters, options.rotationSeed ?? 1, signal, { maxTitles: 4 }).catch(() => []);
      if (!rssItems.length || signal.aborted) return base;
      const merged = [...base.items];
      rssItems.forEach((rssItem, idx) => {
        if (merged.some(existing => existing.id === rssItem.id && existing.media_type === rssItem.media_type)) return;
        merged.splice(Math.min(merged.length, 2 + idx * 4), 0, rssItem);
      });
      return { items: merged.slice(0, 40), hasMore: base.hasMore || merged.length > 40 };
    },
  };
}
/** Compatibility interface; screen-owned contexts use the factory above. */
export const glimpseDiscoveryCatalog: GlimpseCatalog = {
  page: (page, signal) => createGlimpseCatalog({ type: 'all', genre: null, region: 'all', year: '', rating: '0' }, '').page(page, signal),
};

function sourceKindPriority(kind: GlimpseSourceKind): number {
  if (kind === 'scene') return 0;
  if (kind === 'clip') return 1;
  if (kind === 'teaser') return 2;
  if (kind === 'featurette') return 3;
  return 4;
}

export function normalizeGlimpseVideos(item: TmdbMediaItem & GlimpseSeriesDetails, videos: Array<TmdbTrailerVideo & { channel?: string }>, preferredLanguage = 'en'): GlimpseReel[] {
  if (item.media_type !== 'movie' && item.media_type !== 'tv') return [];
  const media = { tmdbId: Number(item.id), mediaType: item.media_type, isAnime: isAnimeContent(item), season: null, episode: null };
  if (!Number.isSafeInteger(media.tmdbId) || media.tmdbId < 1) return [];
  const channelByKey = new Map<string, string>();
  for (const raw of videos) {
    if (raw && typeof raw.key === 'string' && typeof raw.channel === 'string' && raw.channel.trim()) {
      channelByKey.set(raw.key.trim(), raw.channel.trim());
    }
  }
  // Consume only the existing pure normalization interface, never its session or ordering policy.
  return normalizeTrailerCandidates(videos, [], preferredLanguage, item.original_language || preferredLanguage)
    .filter(candidate => candidate.site === 'YouTube')
    .map(candidate => {
      const channel = channelByKey.get(candidate.providerKey);
      const sourceKind = classifyGlimpseClipKind(candidate.type, candidate.name, channel);
      return { candidate, channel, sourceKind };
    })
    .sort((a, b) => {
      const kindDiff = sourceKindPriority(a.sourceKind) - sourceKindPriority(b.sourceKind);
      if (kindDiff !== 0) return kindDiff;
      // For scenes/clips, avoid letting official studio promo clips bury authentic scene channels.
      if (a.sourceKind === 'scene' || a.sourceKind === 'clip') {
        const officialDiff = Number(a.candidate.official) - Number(b.candidate.official);
        if (officialDiff !== 0) return officialDiff;
      }
      return Number(b.candidate.language === preferredLanguage) - Number(a.candidate.language === preferredLanguage)
        || Number(b.candidate.official) - Number(a.candidate.official)
        || b.candidate.score - a.candidate.score
        || a.candidate.id.localeCompare(b.candidate.id);
    })
    .map(({ candidate, channel, sourceKind }) => ({
      schemaVersion: 1, id: glimpseReelId(media, candidate.providerKey), media,
      title: item.title || item.name || 'Orion media', clipTitle: candidate.name,
      video: { provider: 'youtube', key: candidate.providerKey, type: candidate.type, language: candidate.language, durationSeconds: null, dimensions: null },
      artworkPath: item.backdrop_path || item.poster_path || null, posterPath: item.poster_path || null,
      year: (item.release_date || item.first_air_date || '').slice(0, 4) || null,
      sourceKind,
      official: candidate.official,
      ...(channel ? { channel } : {}),
      catalog: { rating: typeof item.vote_average === 'number' && Number.isFinite(item.vote_average) && item.vote_average >= 0 && item.vote_average <= 10 ? item.vote_average : null,
        voteCount: typeof item.vote_count === 'number' && Number.isSafeInteger(item.vote_count) && item.vote_count >= 0 ? item.vote_count : null,
        releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(item.release_date || item.first_air_date || '') ? (item.release_date || item.first_air_date)! : null,
        genreIds: (item.genre_ids || []).filter(id => Number.isSafeInteger(id) && id > 0),
        originCountries: (item.origin_country || []).filter(id => /^[A-Z]{2}$/.test(id)),
        originalLanguage: /^[a-z]{2,3}$/.test(item.original_language || '') ? item.original_language! : null,
        ...(item.media_type === 'tv' ? { seriesFormat: classifyGlimpseSeries(item) } : {}),
        titleAliases: [...new Set([item.original_title, item.original_name].filter((title): title is string => typeof title === 'string' && !!title.trim() && title.length <= 160))].slice(0, 4) },
    }));
}

export const tmdbGlimpseVideoSource: GlimpseVideoSource = {
  async candidates(item, signal) {
    if (item.media_type !== 'movie' && item.media_type !== 'tv') return [];
    const path = '/' + item.media_type + '/' + item.id + '/videos';
    const details = await tmdbFetch<TmdbMediaItem & GlimpseSeriesDetails & { genres?: { id: number }[]; production_countries?: { iso_3166_1: string }[]; videos?: { results?: TmdbTrailerVideo[] } }>('/' + item.media_type + '/' + item.id + '?append_to_response=videos', { signal });
    const enriched = { ...item, ...details, id: item.id, media_type: item.media_type,
      genre_ids: details.genres?.map(genre => genre.id) || item.genre_ids,
      origin_country: details.origin_country?.length ? details.origin_country : item.origin_country?.length ? item.origin_country : details.production_countries?.map(country => country.iso_3166_1) || [] };
    const localized = details.videos || { results: [] };
    if (signal.aborted) throw new Error('Glimpse request cancelled');
    const originalLanguage = item.original_language;
    let preferredLanguage = 'en';
    try { preferredLanguage = String(JSON.parse(mmkvStorageAdapter.get('orion_tmdbLang') || '"en-US"')).split('-')[0]; } catch {}
    const original = originalLanguage && originalLanguage !== preferredLanguage
      ? await tmdbFetch<{ results?: TmdbTrailerVideo[] }>(path, { signal, language: originalLanguage }).catch(error => {
        if (signal.aborted) throw error;
        return { results: [] };
      }) : { results: [] };
    const english = preferredLanguage !== 'en' && originalLanguage !== 'en'
      ? await tmdbFetch<{ results?: TmdbTrailerVideo[] }>(path, { signal, language: 'en' }).catch(error => {
        if (signal.aborted) throw error;
        return { results: [] };
      }) : { results: [] };
    return normalizeGlimpseVideos(
      enriched,
      [
        ...getRssVideosForTitle(item.media_type, Number(item.id)),
        ...curatedGlimpseVideos(enriched),
        ...(localized.results || []),
        ...(original.results || []),
        ...(english.results || []),
      ],
      preferredLanguage,
    );
  },
};
