import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, BackHandler } from 'react-native';
import { useNavigation } from 'expo-router';
import type { MobileDownloadAssetV1, OfflineMediaEntryV1 } from '@orion/shared/types';
import { PlayerStateOverlay } from '../../components/player/PlayerStateOverlay';
import { readMobileDownloadRepositoryV1 } from '../downloads/downloadRepository';
import { getOfflineArtworkUri } from '../library/offlineArtworkCache';
import { artworkIdentityKey } from '../library/offlineArtworkPolicy';

export interface OfflineEpisodeEnd {
  assetId: string;
  id: string;
  season: number;
  episode: number;
}

export interface OfflineEpisodeSuccessor {
  entry: OfflineMediaEntryV1;
  assetId: string;
  title: string;
}

function isFinalizedLibraryAsset(asset: MobileDownloadAssetV1): boolean {
  return asset.destination === 'orion-library'
    && asset.playInOrion
    && asset.availability === 'verified'
    && asset.container === 'mp4'
    && asset.mimeType === 'video/mp4';
}

function findExactSuccessor(origin: OfflineEpisodeEnd): OfflineEpisodeSuccessor | null {
  const { assets, offlineEntries } = readMobileDownloadRepositoryV1();
  const current = assets.find((asset) => asset.assetId === origin.assetId);
  if (!current || current.media.mediaType !== 'tv'
    || String(current.media.id) !== origin.id || current.media.season !== origin.season
    || current.media.episode !== origin.episode) return null;

  const number = origin.episode + 1;
  if (!Number.isSafeInteger(number)) return null;
  const matchesEpisode = (media: OfflineMediaEntryV1['media']) =>
    media.mediaType === 'tv' && media.libraryKind === current.media.libraryKind
    && String(media.id) === origin.id && media.season === origin.season && media.episode === number;
  const entries = offlineEntries.filter((entry) => matchesEpisode(entry.media));
  if (entries.length !== 1) return null;

  const [entry] = entries;
  const available = assets.filter((asset) =>
    asset.assetId !== origin.assetId && entry.assetIds.includes(asset.assetId)
    && matchesEpisode(asset.media) && isFinalizedLibraryAsset(asset));
  const primary = available.find((asset) => asset.assetId === entry.primaryAssetId);
  const chosen = primary || (available.length === 1 ? available[0] : null);
  if (!chosen) return null;
  const title = entry.episodeTitle || entry.media.episodeTitle || chosen.media.episodeTitle
    || (entry.title === entry.media.title ? `Episode ${number}` : entry.title);
  return { entry, assetId: chosen.assetId, title };
}

function cachedEpisodeArtwork(entry: OfflineMediaEntryV1): string | null {
  const episodeKey = artworkIdentityKey(entry.media);
  const seriesKey = artworkIdentityKey({ id: entry.media.id, mediaType: 'tv' });
  const backdrop = entry.backdropPath || entry.media.backdropPath;
  const poster = entry.posterPath || entry.media.posterPath;
  for (const [key, path] of [[episodeKey, backdrop], [episodeKey, poster], [seriesKey, poster], [seriesKey, backdrop]]) {
    if (!key || !path) continue;
    try {
      const cached = getOfflineArtworkUri(key, path);
      if (cached) return cached;
    } catch {
      // A missing or unreadable artwork cache does not affect local playback.
    }
  }
  return null;
}

const RETURN_TO_PLAYER_TIMEOUT_MS = 5_000;

export interface OfflineHandoff {
  sessionId: string;
  origin: OfflineEpisodeEnd;
  successorAssetId: string;
  observeInterruption: (listener: () => void) => () => void;
}

export function getNativeOfflineSuccessor(origin: OfflineEpisodeEnd) {
  const next = findExactSuccessor(origin);
  if (!next) return null;
  return {
    assetId: next.assetId,
    title: next.title,
    season: origin.season,
    episode: origin.episode + 1,
    artwork: cachedEpisodeArtwork(next.entry),
  };
}

export function OfflineUpNext({ handoff, isPlayerForeground, onPlay, onExit }: {
  handoff: OfflineHandoff;
  isPlayerForeground: () => boolean;
  onPlay: (handoff: OfflineHandoff, successor: OfflineEpisodeSuccessor) => boolean;
  onExit: () => void | Promise<void>;
}) {
  const navigation = useNavigation();
  const [failed, setFailed] = useState(false);
  const callbacks = useRef({ onPlay, onExit });
  callbacks.current = { onPlay, onExit };
  const cancelRef = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    let phase: 'waiting' | 'cancelled' | 'closed' = 'waiting';
    const deadline = Date.now() + RETURN_TO_PLAYER_TIMEOUT_MS;
    const active = () => isPlayerForeground() && navigation.isFocused();
    const resume = () => {
      if (phase === 'closed' || !active()) return;
      if (phase === 'cancelled' || Date.now() >= deadline) {
        phase = 'closed';
        clearTimeout(timer);
        void callbacks.current.onExit();
        return;
      }
      const next = findExactSuccessor(handoff.origin);
      phase = 'closed';
      clearTimeout(timer);
      try {
        if (next?.assetId === handoff.successorAssetId && callbacks.current.onPlay(handoff, next)) return;
      } catch {
        // A route failure cannot launch a different asset.
      }
      setFailed(true);
    };
    const cancel = () => {
      if (phase === 'waiting') phase = 'cancelled';
      if (phase === 'closed' && active()) void callbacks.current.onExit();
      else resume();
    };
    const timer = setTimeout(cancel, RETURN_TO_PLAYER_TIMEOUT_MS);
    cancelRef.current = cancel;
    const stop = handoff.observeInterruption(cancel);
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') resume(); });
    const focus = AppState.addEventListener('focus', resume);
    const navFocus = navigation.addListener('focus', resume);
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      cancel();
      return true;
    });
    resume();
    return () => {
      phase = 'closed';
      clearTimeout(timer);
      cancelRef.current = () => {};
      stop();
      app.remove();
      focus.remove();
      navFocus();
      back.remove();
    };
  }, [handoff, isPlayerForeground, navigation]);

  return <PlayerStateOverlay
    state={failed ? 'failed' : 'preparing'}
    detail={failed ? 'The next episode is no longer available for offline playback.' : 'Opening the next downloaded episode.'}
    onBack={() => cancelRef.current()}
  />;
}
