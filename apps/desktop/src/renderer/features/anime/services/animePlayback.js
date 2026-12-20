import { getSourceUrl } from '@orion/shared/sources';
import { isDesktopAnimeSource } from './animePreferences';
export function animeIdentityMatches(identity, id, type, season, episode) {
  return identity?.tmdbId === String(id) && Number.isSafeInteger(identity.anilistId) && identity.anilistId > 0
    && (type === 'movie' ? identity.mediaType === 'movie' : identity.season === season && identity.episode === episode);
}
export function desktopAnimePlaybackUrl(sourceId, identity, variant, position = 0, sessionId = crypto.randomUUID()) {
  if (!isDesktopAnimeSource(sourceId) || !identity || !['sub','dub'].includes(variant)) return 'about:blank';
  const film = identity.mediaType === 'movie';
  const ordinal = film ? 1 : identity.providerEpisode ?? identity.episode;
  if (!Number.isSafeInteger(ordinal) || ordinal < 1 || !Number.isSafeInteger(identity.anilistId) || identity.anilistId < 1) return 'about:blank';
  const start = Number.isFinite(position) && position > 0 ? Math.floor(position) : 0;
  const target = getSourceUrl(sourceId, 'tv', { tmdbId: identity.tmdbId, anilistId: identity.anilistId }, film ? 1 : identity.season, ordinal,
    sourceId === 'aniembed' ? { lang: variant, autoplay: '1', t: start } : { variant, autoplay: 'true', autonext: 'false', start });
  return sourceId === 'anilink' ? 'orion-media://player/anilink?src=' + encodeURIComponent(target) + '&session=' + encodeURIComponent(sessionId) : target;
}
