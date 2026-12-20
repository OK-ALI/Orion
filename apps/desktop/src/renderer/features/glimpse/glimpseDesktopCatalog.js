import { tmdbFetch } from "../../services/tmdb";
import { getRegionQueryParams } from "../../shared/utils/discoverRegions";
import {
  GLIMPSE_SCENE_CHANNELS,
  classifyGlimpseClipKind,
  inferCandidateTitlesFromClipName,
  parseYouTubeRssXml,
} from "./glimpseDesktopIntelligence";

export const GLIMPSE_MOVIE_GENRES = Object.freeze([
  { id: 28, name: "Action", type: "movie" },
  { id: 12, name: "Adventure", type: "movie" },
  { id: 16, name: "Animation", type: "movie" },
  { id: 35, name: "Comedy", type: "movie" },
  { id: 80, name: "Crime", type: "movie" },
  { id: 99, name: "Documentary", type: "movie" },
  { id: 18, name: "Drama", type: "movie" },
  { id: 10751, name: "Family", type: "movie" },
  { id: 14, name: "Fantasy", type: "movie" },
  { id: 27, name: "Horror", type: "movie" },
  { id: 9648, name: "Mystery", type: "movie" },
  { id: 10749, name: "Romance", type: "movie" },
  { id: 878, name: "Sci-Fi", type: "movie" },
  { id: 53, name: "Thriller", type: "movie" },
]);

export const GLIMPSE_TV_GENRES = Object.freeze([
  { id: 10759, name: "Action & Adventure", type: "tv" },
  { id: 16, name: "Animation", type: "tv" },
  { id: 35, name: "Comedy", type: "tv" },
  { id: 80, name: "Crime", type: "tv" },
  { id: 18, name: "Drama", type: "tv" },
  { id: 10751, name: "Family", type: "tv" },
  { id: 9648, name: "Mystery", type: "tv" },
  { id: 10765, name: "Sci-Fi & Fantasy", type: "tv" },
  { id: 10768, name: "War & Politics", type: "tv" },
]);

const GLIMPSE_SOAP_GENRE = 10766;

export function createGlimpseWrapperUrl(videoKey, { muted = true, privacyEnhanced = true } = {}) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoKey || ""))) return "";
  const params = new URLSearchParams({
    provider: "youtube",
    candidate: `glimpse:${videoKey}`,
    key: videoKey,
  });
  if (privacyEnhanced) params.set("privacy", "1");
  if (muted) params.set("muted", "1");
  return `orion-trailer://player/embed?${params.toString()}`;
}

export function glimpseFailureMessage(code) {
  const num = Number(code);
  if (num === 101 || num === 150) return "The uploader does not allow this clip to play inside other apps.";
  if (num === 100) return "YouTube reports this clip as unavailable, private, or removed.";
  if (num === 153) return "YouTube could not verify this embedded player. Retry or open it on YouTube.";
  if (num === 2 || num === 5) return "YouTube could not play this clip here. Try another clip or open it on YouTube.";
  return "This clip could not play right now. Try retrying, skipping, or opening it on YouTube.";
}

function videoTypePriority(type, name) {
  const label = String(type || "").trim().toLowerCase();
  const title = String(name || "");
  if (label === "clip") return 0;
  if (label === "teaser") return 1;
  if (label === "promo" || /\b(promo|tv spot|scene)\b/i.test(title)) return 2;
  if (label === "featurette" || label === "behind the scenes") return 4;
  if (label === "trailer") return 3;
  return 5;
}

function isAnimeItem(item) {
  const genres = item?.genre_ids || item?.genres?.map((g) => g.id) || [];
  const countries = item?.origin_country || [];
  return genres.includes(16) && (countries.includes("JP") || item?.original_language === "ja");
}

function pickBestClipFromVideos(videos = [], preferredLanguage = "en") {
  const yt = videos.filter((v) => v && v.site === "YouTube" && /^[A-Za-z0-9_-]{11}$/.test(String(v.key || "")));
  if (!yt.length) return null;
  yt.sort((a, b) => (
    videoTypePriority(a.type, a.name) - videoTypePriority(b.type, b.name)
    || Number((b.iso_639_1 || "").toLowerCase() === preferredLanguage) - Number((a.iso_639_1 || "").toLowerCase() === preferredLanguage)
    || Number(Boolean(b.official)) - Number(Boolean(a.official))
    || String(b.published_at || "").localeCompare(String(a.published_at || ""))
  ));
  return yt[0];
}

export async function fetchTmdbGlimpseBatch({
  apiKey,
  filters,
  query = "",
  page = 1,
  signal,
  preferredLanguage = "en",
}) {
  if (!apiKey) return { reels: [], hasMore: false };
  const search = String(query || "").trim().slice(0, 120);
  const typeFilter = filters?.type || "all";
  const genre = filters?.genre || null;
  const region = filters?.region || "all";
  const subfilter = filters?.subfilter || "all";
  const year = String(filters?.year || "").trim();
  const minRating = String(filters?.rating || "0");
  const isFiltered = typeFilter !== "all" || Boolean(genre) || region !== "all" || Boolean(year) || minRating !== "0";

  const types = genre
    ? [genre.type]
    : typeFilter === "movie"
      ? ["movie"]
      : typeFilter === "tv"
        ? ["tv"]
        : ["movie", "tv"];

  const { countryParam, languageParam } = getRegionQueryParams(region, subfilter);

  const responses = await Promise.all(types.map(async (mediaType) => {
    const genreParam = typeFilter === "anime"
      ? `&with_genres=16${region === "all" ? "&with_origin_country=JP" : ""}`
      : genre
        ? `&with_genres=${genre.id}`
        : "";
    const yearParam = year
      ? `&${mediaType === "movie" ? "primary_release_year" : "first_air_date_year"}=${encodeURIComponent(year)}`
      : "";
    const url = search
      ? `/search/${mediaType}?query=${encodeURIComponent(search)}&include_adult=false&page=${page}`
      : !isFiltered
        ? `/trending/${mediaType}/week?page=${page}`
        : `/discover/${mediaType}?sort_by=popularity.desc&include_adult=false${countryParam}${languageParam}${genreParam}${yearParam}${mediaType === "tv" && region === "bollywood" ? `&without_genres=${GLIMPSE_SOAP_GENRE}` : ""}&vote_average.gte=${encodeURIComponent(minRating)}&page=${page}`;
    const data = await tmdbFetch(url, apiKey, { signal });
    return {
      mediaType,
      totalPages: Number(data?.total_pages || 1),
      items: (data?.results || []).map((item) => ({ ...item, media_type: mediaType })),
    };
  }));

  const hasMore = responses.some((r) => page < r.totalPages);
  const merged = responses
    .flatMap((r) => r.items)
    .filter((item) => item?.id && (item.title || item.name))
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 16);

  const videoResults = await Promise.allSettled(merged.map(async (item) => {
    const details = await tmdbFetch(
      `/${item.media_type}/${item.id}?append_to_response=videos`,
      apiKey,
      { signal },
    );
    const allVideos = [...(details?.videos?.results || [])];
    let best = pickBestClipFromVideos(allVideos, preferredLanguage);
    const origLang = details?.original_language || item?.original_language;
    if (!best && origLang && origLang !== preferredLanguage) {
      const alt = await tmdbFetch(
        `/${item.media_type}/${item.id}/videos?language=${encodeURIComponent(origLang)}`,
        apiKey,
        { signal },
      ).catch(() => ({ results: [] }));
      best = pickBestClipFromVideos(alt?.results || [], origLang);
    }
    if (!best) return null;

    const genreIds = (details?.genres?.map((g) => g.id) || item.genre_ids || []).filter((id) => Number.isSafeInteger(id));
    const releaseDate = item.release_date || item.first_air_date || details?.release_date || details?.first_air_date || "";
    const title = item.title || item.name || details?.title || details?.name || "Orion title";
    const clipTitle = best.name || "Official clip";
    const posterPath = details?.poster_path || item.poster_path || null;
    const backdropPath = details?.backdrop_path || item.backdrop_path || posterPath || null;

    return {
      id: `tmdb:${item.media_type}:${item.id}:${best.key}`,
      tmdbId: Number(item.id),
      mediaType: item.media_type,
      videoKey: best.key,
      title,
      clipTitle,
      year: releaseDate.slice(0, 4) || null,
      rating: typeof item.vote_average === "number" ? Number(item.vote_average.toFixed(1)) : null,
      genreIds,
      anime: isAnimeItem({ ...item, genre_ids: genreIds }),
      kind: classifyGlimpseClipKind(best.type, clipTitle, ""),
      official: Boolean(best.official),
      channelId: null,
      channelName: best.official ? "Official" : "TMDB",
      publishedAt: best.published_at || releaseDate || null,
      posterPath,
      backdropPath,
      artworkUrl: backdropPath ? `https://image.tmdb.org/t/p/w780${backdropPath}` : `https://i.ytimg.com/vi/${best.key}/hqdefault.jpg`,
      overview: details?.overview || item.overview || "",
      rawItem: { ...item, ...details, id: item.id, media_type: item.media_type, poster_path: posterPath, backdrop_path: backdropPath, genre_ids: genreIds },
    };
  }));

  const reels = [];
  const seenKeys = new Set();
  for (const res of videoResults) {
    if (res.status === "fulfilled" && res.value && !seenKeys.has(res.value.videoKey)) {
      seenKeys.add(res.value.videoKey);
      reels.push(res.value);
    }
  }
  return { reels, hasMore };
}

export async function resolveSceneEntryToTmdb(entry, apiKey, signal) {
  if (!apiKey || !entry || entry.tmdbId) return entry;
  const inferred = inferCandidateTitlesFromClipName(entry.clipTitle);
  const candidateTitle = inferred?.titles?.[0] || String(entry.title || "").trim();
  if (!candidateTitle || candidateTitle.length < 2) return entry;
  try {
    // Always use /search/multi so anime movies (e.g. GKIDS) and anime series (e.g. Crunchyroll) both match.
    const res = await tmdbFetch(
      `/search/multi?query=${encodeURIComponent(candidateTitle)}&include_adult=false&page=1`,
      apiKey,
      { signal },
    );
    const list = (res?.results || []).filter((r) => r.media_type === "movie" || r.media_type === "tv");
    if (!list.length) return entry;
    const targetLower = candidateTitle.toLowerCase();
    const preferMedia = entry.channelId === "crunchyroll" ? "tv" : entry.channelId === "gkids" ? "movie" : null;
    const score = (r) => {
      const name = String(r.title || r.name || "").toLowerCase();
      const orig = String(r.original_title || r.original_name || "").toLowerCase();
      let s = 0;
      if (name === targetLower || orig === targetLower) s += 10;
      else if (name.startsWith(targetLower) || orig.startsWith(targetLower)) s += 6;
      else if (name.includes(targetLower)) s += 3;
      const year = String(r.release_date || r.first_air_date || "").slice(0, 4);
      if (entry.year && year === entry.year) s += 4;
      if (preferMedia && r.media_type === preferMedia) s += 2;
      if (entry.anime && isAnimeItem(r)) s += 3;
      s += Math.min(2, (r.popularity || 0) / 50);
      return s;
    };
    const match = [...list].sort((a, b) => score(b) - score(a))[0];
    if (!match || !match.id) return entry;
    const mediaType = match.media_type === "tv" ? "tv" : "movie";
    const posterPath = match.poster_path || null;
    const backdropPath = match.backdrop_path || posterPath || null;
    const releaseDate = match.release_date || match.first_air_date || "";
    return {
      ...entry,
      tmdbId: Number(match.id),
      mediaType,
      title: match.title || match.name || entry.title,
      year: releaseDate.slice(0, 4) || entry.year || null,
      rating: typeof match.vote_average === "number" ? Number(match.vote_average.toFixed(1)) : null,
      genreIds: (match.genre_ids || entry.genreIds || []).filter((id) => Number.isSafeInteger(id)),
      anime: entry.anime || isAnimeItem(match),
      posterPath,
      backdropPath,
      artworkUrl: backdropPath ? `https://image.tmdb.org/t/p/w780${backdropPath}` : entry.thumbnail,
      overview: match.overview || "",
      rawItem: { ...match, media_type: mediaType },
    };
  } catch {
    return entry;
  }
}

export async function fetchSceneHubBatch({ hubId, apiKey, signal, resolveLimit = 8 }) {
  const channels = hubId && hubId !== "all"
    ? GLIMPSE_SCENE_CHANNELS.filter((c) => c.id === hubId)
    : GLIMPSE_SCENE_CHANNELS;

  const results = await Promise.allSettled(channels.map(async (channel) => {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel.channelId}`, { signal });
    if (!res.ok) throw new Error("RSS fetch failed");
    const parsed = parseYouTubeRssXml(await res.text(), channel);
    return parsed.slice(0, hubId === "all" ? 4 : 15);
  }));

  const raw = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const deduped = [];
  const seen = new Set();
  for (const item of raw) {
    if (!seen.has(item.videoKey)) {
      seen.add(item.videoKey);
      deduped.push({
        ...item,
        artworkUrl: item.thumbnail,
      });
    }
  }

  // Enrich the top batch with TMDB metadata so Open Details & taste scoring work cleanly
  const toResolve = deduped.slice(0, resolveLimit);
  const rest = deduped.slice(resolveLimit);
  const enriched = await Promise.all(toResolve.map((item) => resolveSceneEntryToTmdb(item, apiKey, signal)));
  return [...enriched, ...rest];
}
