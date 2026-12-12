import { recordDeviceMyListToggleV1 } from '../features/library/deviceLibraryRemovalIntent';
import React, { createContext, useContext, useLayoutEffect, useState, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  TmdbMediaItem,
  type ContinueWatchingEntry,
  type MobilePlaybackEvidence,
  type PlaybackProgressV3,
} from '@orion/shared/types';
import { tmdbFetch, type IStorageAdapter } from '@orion/shared/api';
import { resolveSourcePreference, rememberSourcePreference, type SourcePreference, type SourceVariant } from '../features/library/sourceAffinity';
import { getAnimeAffinity } from '../features/playback/animeSourceAffinity';
import { canPersistVerifiedPlayback } from '../features/playback/playbackEvidence';
import { updateMobileDiagnostics } from '../services/mobileDiagnostics';
import {
  historyEntryKey,
  markProgressRecordWatched,
  normalizePlaybackProgress,
  playbackProgressKey,
  selectContinueWatching,
  withoutHistoryEntry,
  withoutProgressRecord,
} from '../features/library/playbackLibrary';
import {
  isEpisodeWatchedRecord,
  isSavedItemFullyWatched,
  isSeasonWatchedCollection,
  withSeasonWatched,
  withSeriesWatchedSummary,
  withoutEpisodeWatched,
  withoutSeasonWatched,
} from '../features/library/watchedState';
import {
  replacePersistedMyListV1,
  persistLocalMyListPairV1,
  type PersistedMyListReceiptV1,
} from '../features/library/myListPersistence';
import {
  assertLibraryWriteAllowedV1,
  canWriteLibraryV1,
  deferLibraryWriteUntilTransitionReleasedV1,
  getLibraryRuntimeTransitionCompletionVersionV1,
  subscribeLibraryRuntimeTransitionsV1,
} from '../features/library/libraryRuntimeTransitionCoordinator';

let deferredPlaybackSequence = 0;

function portableDeferredImagePath(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 512 && /^\/[A-Za-z0-9_./-]+$/.test(value)
    && !value.startsWith('//') && !value.includes('..') ? value : null;
}

function getLibraryMediaType(item: any = {}) {
  return item.media_type || (item.first_air_date || item.name ? "tv" : "movie");
}

function getLibraryTitle(item: any = {}) {
  return item.title || item.name || "Untitled";
}

function getLibraryYear(item: any = {}) {
  return String(item.release_date || item.first_air_date || item.year || "").slice(0, 4);
}

function toLibraryRecord(item: any = {}, mediaType = getLibraryMediaType(item)) {
  const releaseDate = item.release_date || "";
  const firstAirDate = item.first_air_date || "";
  const title = mediaType === "tv" ? item.name || item.title || "Untitled" : getLibraryTitle(item);
  return {
    ...item,
    id: item.id,
    media_type: mediaType,
    title,
    poster_path: item.poster_path || null,
    backdrop_path: item.backdrop_path || null,
    release_date: releaseDate,
    first_air_date: firstAirDate,
    vote_average: Number.isFinite(Number(item.vote_average)) ? Number(item.vote_average) : null,
    year: getLibraryYear({ ...item, release_date: releaseDate, first_air_date: firstAirDate }),
  };
}

const STORAGE_KEYS = {
  SAVED: 'saved',
  SAVED_ORDER: 'savedOrder',
  PROGRESS: 'progress',
  HISTORY: 'history',
  WATCHED: 'watched',
};

interface LibraryContextType {
  saved: Record<string, any>;
  savedOrder: string[];
  history: any[];
  watched: Record<string, any>;
  progress: Record<string, any>;
  toggleSave: (item: TmdbMediaItem) => void;
  replaceMyListFromSync: (
    saved: Record<string, any>,
    savedOrder: string[],
  ) => PersistedMyListReceiptV1;
  replaceWatchedFromSync: (watched: Record<string, any>) => void;
  replaceViewingActivityFromSync: (history: any[], progress: Record<string, any>) => void;
  isSaved: (item: TmdbMediaItem) => boolean;
  markWatched: (item: TmdbMediaItem, options?: { isEpisode?: boolean, seriesId?: number | string }) => void;
  markUnwatched: (item: TmdbMediaItem, options?: { isEpisode?: boolean, seriesId?: number | string }) => void;
  isWatched: (item: TmdbMediaItem, options?: { isEpisode?: boolean, seriesId?: number | string }) => boolean;
  isItemFullyWatched: (item: TmdbMediaItem) => boolean;
  reconcileSeriesWatched: (series: TmdbMediaItem) => void;
  markSeasonWatched: (series: TmdbMediaItem, seasonNumber: number, episodes: any[]) => void;
  markSeasonUnwatched: (seriesId: number | string, seasonNumber: number, episodes: any[]) => void;
  isSeasonWatched: (seriesId: number | string, seasonNumber: number, episodes: any[]) => boolean;
  clearHistory: () => void;
  removeHistoryEntry: (key: string) => void;
  removeProgress: (key: string) => void;
  markProgressWatched: (key: string) => void;
  getContinueWatching: () => ContinueWatchingEntry[];
  enrichPlaybackMetadata: (key: string) => Promise<void>;
  recordPlayback: (record: {
    item: any;
    mediaType: 'movie' | 'tv';
    currentTime: number;
    duration: number;
    sourceId?: string | null;
    sourceVariant?: SourceVariant;
    season?: number | null;
    episode?: number | null;
    evidence?: MobilePlaybackEvidence | null;
    sessionId?: string | null;
    completionVerified?: boolean;
  }) => void;
  getPlaybackSourcePreference: (mediaType: 'movie' | 'tv', id: string | number) => SourcePreference | null;
  getPlaybackProgress: (mediaType: 'movie' | 'tv', id: string | number, season?: number | null, episode?: number | null) => PlaybackProgressV3 | null;
}

const LibraryContext = createContext<LibraryContextType | null>(null);

type LibraryVisualContextType = Pick<
  LibraryContextType,
  | 'saved'
  | 'watched'
  | 'toggleSave'
  | 'isSaved'
  | 'markWatched'
  | 'markUnwatched'
  | 'isWatched'
  | 'isItemFullyWatched'
  | 'reconcileSeriesWatched'
  | 'markSeasonWatched'
  | 'markSeasonUnwatched'
  | 'isSeasonWatched'
>;

type LibraryPlaybackActionsContextType = Pick<
  LibraryContextType,
  'recordPlayback' | 'getPlaybackProgress' | 'getPlaybackSourcePreference'
>;

const LibraryVisualContext = createContext<LibraryVisualContextType | null>(null);
const LibraryPlaybackActionsContext = createContext<LibraryPlaybackActionsContextType | null>(null);

function safeParse(str: string | null, fallback: any) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

// The default keeps isolated engine/test hosts compatible; the sole app root
// supplies a live, exact-epoch admission check and retiring playback guard.
const allowStandaloneLibrary = () => true;
const denyRetiringPlayback = () => false;
export function LibraryProvider({ children, storage, profileId = null,
  isAdmissionOpen = allowStandaloneLibrary, canPersistRetiringPlayback = denyRetiringPlayback,
}: { children: React.ReactNode; storage: IStorageAdapter; profileId?: string | null;
  isAdmissionOpen?: () => boolean; canPersistRetiringPlayback?: () => boolean;
}) {
  const [saved, setSaved] = useState<Record<string, any>>(() => safeParse(storage.get(STORAGE_KEYS.SAVED), {}));
  const [savedOrder, setSavedOrder] = useState<string[]>(() => safeParse(storage.get(STORAGE_KEYS.SAVED_ORDER), []));
  const [history, setHistory] = useState<any[]>(() => safeParse(storage.get(STORAGE_KEYS.HISTORY), []));
  const [watched, setWatched] = useState<Record<string, any>>(() => safeParse(storage.get(STORAGE_KEYS.WATCHED), {}));
  const [progress, setProgress] = useState<Record<string, any>>(() => safeParse(storage.get(STORAGE_KEYS.PROGRESS), {}));
  const getTransitionCompletionVersion = useCallback(
    () => getLibraryRuntimeTransitionCompletionVersionV1(profileId),
    [profileId],
  );
  const transitionCompletionVersion = useSyncExternalStore(
    subscribeLibraryRuntimeTransitionsV1,
    getTransitionCompletionVersion,
    () => 0,
  );

  const savedRef = useRef(saved);
  const savedOrderRef = useRef(savedOrder);
  const watchedRef = useRef(watched);
  const historyRef = useRef(history);
  const progressRef = useRef(progress);
  const metadataRequestsRef = useRef(new Map<string, Promise<void>>());

  // The refs are the authoritative synchronous writer state. Every mutation
  // updates them directly; a delayed passive effect must not restore old state.
  const transitionCompletionVersionRef = useRef(transitionCompletionVersion);
  const boundStorageRef = useRef(storage);
  const boundAdmissionRef = useRef(isAdmissionOpen);
  const boundProfileRef = useRef(profileId);
  const rehydrate = useCallback((version: number) => {
    // A reconciliation engine writes through its explicit storage port rather
    // than LibraryContext. Rehydrate every collection after the fence releases
    // so the mounted UI reflects the verified durable result.
    const nextSaved = safeParse(storage.get(STORAGE_KEYS.SAVED), {});
    const nextSavedOrder = safeParse(storage.get(STORAGE_KEYS.SAVED_ORDER), []);
    const nextWatched = safeParse(storage.get(STORAGE_KEYS.WATCHED), {});
    const nextHistory = safeParse(storage.get(STORAGE_KEYS.HISTORY), []);
    const nextProgress = safeParse(storage.get(STORAGE_KEYS.PROGRESS), {});
    transitionCompletionVersionRef.current = version;
    boundProfileRef.current = profileId;
    boundStorageRef.current = storage;
    boundAdmissionRef.current = isAdmissionOpen;
    savedRef.current = nextSaved;
    savedOrderRef.current = nextSavedOrder;
    watchedRef.current = nextWatched;
    historyRef.current = nextHistory;
    progressRef.current = nextProgress;
    setSaved(nextSaved);
    setSavedOrder(nextSavedOrder);
    setWatched(nextWatched);
    setHistory(nextHistory);
    setProgress(nextProgress);
  }, [storage, profileId, isAdmissionOpen]);
  const isCurrentBinding = useCallback(() => boundStorageRef.current === storage
    && boundProfileRef.current === profileId && boundAdmissionRef.current === isAdmissionOpen,
    [storage, profileId, isAdmissionOpen]);
  const refreshAfterRelease = useCallback(() => {
    const version = getLibraryRuntimeTransitionCompletionVersionV1(profileId);
    if (transitionCompletionVersionRef.current !== version) rehydrate(version);
  }, [profileId, rehydrate]);
  const canAdmit = useCallback(() => {
    if (!isCurrentBinding() || !isAdmissionOpen()) return false;
    // A synchronous release listener can write before React commits the
    // external-store notification. Rebase before using any collection ref.
    if (canWriteLibraryV1(profileId)) refreshAfterRelease();
    return isCurrentBinding() && isAdmissionOpen();
  }, [isCurrentBinding, isAdmissionOpen, profileId, refreshAfterRelease]);
  useLayoutEffect(() => {
    const previousVersion = transitionCompletionVersionRef.current;
    if (transitionCompletionVersion === previousVersion && isCurrentBinding()) return;
    // Read the live counter, not a possibly stale render snapshot.
    rehydrate(getLibraryRuntimeTransitionCompletionVersionV1(profileId));
  }, [transitionCompletionVersion, isCurrentBinding, rehydrate, profileId]);

  const getMediaType = useCallback((item: any) => getLibraryMediaType(item), []);

  const toggleSave = useCallback((item: TmdbMediaItem) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const mediaType = getMediaType(item);
    const key = `${mediaType}_${item.id}`;
    const current = savedRef.current;
    const next = { ...current };

    const previousOrder = savedOrderRef.current.length ? savedOrderRef.current : Object.keys(current);
    let order: string[];
    if (current[key]) {
      delete next[key];
      order = previousOrder.filter(k => k !== key);
    } else {
      const { sharedFromOrion: _origin, ...catalogItem } = item as TmdbMediaItem & { sharedFromOrion?: unknown };
      next[key] = toLibraryRecord(catalogItem, mediaType);
      order = [...previousOrder, key];
    }
    // Keep both durable keys consistent before yielding to an account transition.
    // React state updaters must not perform delayed storage writes.
    const deviceBefore = profileId === null ? {saved:storage.get(STORAGE_KEYS.SAVED), savedOrder:storage.get(STORAGE_KEYS.SAVED_ORDER)} : null;
    persistLocalMyListPairV1(storage, next, order);
    if (deviceBefore) recordDeviceMyListToggleV1(storage, deviceBefore, key, !!current[key]);
    savedRef.current = next;
    savedOrderRef.current = order;
    setSaved(next);
    setSavedOrder(savedOrderRef.current);
  }, [getMediaType, profileId, storage, canAdmit]);

  const replaceMyListFromSync = useCallback((nextSaved: Record<string, any>, nextSavedOrder: string[]) => {
    if (!canAdmit()) throw Error('LIBRARY_STARTUP_ADMISSION_CLOSED');
    assertLibraryWriteAllowedV1(profileId);
    const persisted = replacePersistedMyListV1(storage, nextSaved, nextSavedOrder);
    savedRef.current = persisted.saved;
    savedOrderRef.current = [...persisted.savedOrder];
    setSaved(persisted.saved);
    setSavedOrder(savedOrderRef.current);
    return persisted;
  }, [profileId, storage, canAdmit]);

  const replaceWatchedFromSync = useCallback((nextWatched: Record<string, any>) => {
    if (!canAdmit()) throw Error('LIBRARY_STARTUP_ADMISSION_CLOSED');
    assertLibraryWriteAllowedV1(profileId);
    const previousWatched = storage.get(STORAGE_KEYS.WATCHED);
    try {
      storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(nextWatched));
    } catch (error) {
      try {
        if (previousWatched == null) storage.remove(STORAGE_KEYS.WATCHED);
        else storage.set(STORAGE_KEYS.WATCHED, previousWatched);
      } catch {
        // Do not mutate React state if the Watched replacement did not persist.
      }
      throw error;
    }
    watchedRef.current = nextWatched;
    setWatched(nextWatched);
  }, [profileId, storage, canAdmit]);

  const isSaved = useCallback((item: TmdbMediaItem) => {
    const key = `${getMediaType(item)}_${item.id}`;
    return !!savedRef.current[key];
  }, [getMediaType]);

  const replaceViewingActivityFromSync = useCallback((nextHistory: any[], nextProgress: Record<string, any>) => {
    if (!canAdmit()) throw Error('LIBRARY_STARTUP_ADMISSION_CLOSED');
    assertLibraryWriteAllowedV1(profileId);
    const previousHistory = storage.get(STORAGE_KEYS.HISTORY);
    const previousProgress = storage.get(STORAGE_KEYS.PROGRESS);
    try {
      storage.set(STORAGE_KEYS.HISTORY, JSON.stringify(nextHistory));
      storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(nextProgress));
    } catch (error) {
      try {
        if (previousHistory == null) storage.remove(STORAGE_KEYS.HISTORY);
        else storage.set(STORAGE_KEYS.HISTORY, previousHistory);
        if (previousProgress == null) storage.remove(STORAGE_KEYS.PROGRESS);
        else storage.set(STORAGE_KEYS.PROGRESS, previousProgress);
      } catch {
        // Do not publish partial History/Progress state when durable storage
        // could not be restored. Storage health diagnostics own that failure.
      }
      throw error;
    }
    historyRef.current = nextHistory;
    progressRef.current = nextProgress;
    setHistory(nextHistory);
    setProgress(nextProgress);
  }, [profileId, storage, canAdmit]);

  const getWatchedKey = useCallback((item: any, options?: { isEpisode?: boolean, seriesId?: number | string }) => {
    if (options?.isEpisode && options.seriesId) {
      return `tv_${options.seriesId}_episode_${item.id}`;
    }
    return `${getMediaType(item)}_${item.id}`;
  }, [getMediaType]);

  const markWatched = useCallback((item: any, options?: { isEpisode?: boolean, seriesId?: number | string }) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const key = getWatchedKey(item, options);
    const mediaType = getMediaType(item);

    const record = toLibraryRecord(item, mediaType);
    if (options?.isEpisode && options.seriesId) {
      record.is_episode = true;
      record.series_id = options.seriesId;
      // Add episode number prefix if available
      if (item.episode_number) {
        record.title = `E${item.episode_number} - ${record.title}`;
      }
    }

    const next = { ...watchedRef.current, [key]: { ...record, timestamp: Date.now() } };
    watchedRef.current = next;
    setWatched(next);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next));
  }, [getWatchedKey, getMediaType, profileId, storage, canAdmit]);

  const markUnwatched = useCallback((item: any, options?: { isEpisode?: boolean, seriesId?: number | string }) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = options?.isEpisode && options.seriesId
      ? withoutEpisodeWatched(watchedRef.current, options.seriesId, item)
      : (() => {
          const key = getWatchedKey(item, options);
          const copy = { ...watchedRef.current };
          delete copy[key];
          return copy;
        })();
    if (next === watchedRef.current) return;
    watchedRef.current = next;
    setWatched(next);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next));
  }, [getWatchedKey, profileId, storage, canAdmit]);

  const isWatched = useCallback((item: any, options?: { isEpisode?: boolean, seriesId?: number | string }) => {
    if (options?.isEpisode && options.seriesId) {
      return isEpisodeWatchedRecord(watchedRef.current, options.seriesId, item);
    }
    const key = getWatchedKey(item, options);
    return !!watchedRef.current[key];
  }, [getWatchedKey]);

  const isItemFullyWatched = useCallback((item: any) => (
    isSavedItemFullyWatched(watchedRef.current, item)
  ), []);

  const reconcileSeriesWatched = useCallback((series: any) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    if (!series || series.id == null) return;
    const next = withSeriesWatchedSummary(watchedRef.current, series);
    if (next === watchedRef.current) return;
    watchedRef.current = next;
    setWatched(next);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next));
  }, [profileId, storage, canAdmit]);

  const markSeasonWatched = useCallback((series: any, seasonNumber: number, episodes: any[]) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = withSeasonWatched(watchedRef.current, series, seasonNumber, episodes);
    if (next === watchedRef.current) return;
    watchedRef.current = next;
    setWatched(next);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next));
  }, [profileId, storage, canAdmit]);

  const markSeasonUnwatched = useCallback((seriesId: number | string, seasonNumber: number, episodes: any[]) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = withoutSeasonWatched(watchedRef.current, seriesId, seasonNumber, episodes);
    if (next === watchedRef.current) return;
    watchedRef.current = next;
    setWatched(next);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next));
  }, [profileId, storage, canAdmit]);

  const isSeasonWatched = useCallback((seriesId: number | string, seasonNumber: number, episodes: any[]) => (
    isSeasonWatchedCollection(watchedRef.current, seriesId, seasonNumber, episodes)
  ), []);

  const clearHistory = useCallback(() => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    historyRef.current = [];
    setHistory([]);
    storage.set(STORAGE_KEYS.HISTORY, JSON.stringify([]));
  }, [profileId, storage, canAdmit]);

  const removeHistoryEntry = useCallback((key: string) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = withoutHistoryEntry(historyRef.current, key);
    historyRef.current = next;
    setHistory(next);
    storage.set(STORAGE_KEYS.HISTORY, JSON.stringify(next));
  }, [profileId, storage, canAdmit]);

  const getProgressKey = useCallback((
    mediaType: 'movie' | 'tv',
    id: string | number,
    season?: number | null,
    episode?: number | null,
  ) => {
    return playbackProgressKey(mediaType, id, season, episode);
  }, []);

  const removeProgress = useCallback((key: string) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = withoutProgressRecord(progressRef.current, key);
    if (next === progressRef.current) return;
    progressRef.current = next;
    setProgress(next);
    storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(next));
  }, [profileId, storage, canAdmit]);

  const markProgressWatched = useCallback((key: string) => {
    if (!canAdmit()) return;
    if (!canWriteLibraryV1(profileId)) return;
    const next = markProgressRecordWatched(progressRef.current, watchedRef.current, key);
    if (!next) return;
    watchedRef.current = next.watched;
    progressRef.current = next.progress;
    setWatched(next.watched);
    setProgress(next.progress);
    storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(next.watched));
    storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(next.progress));
  }, [profileId, storage, canAdmit]);

  const getContinueWatching = useCallback(
    () => selectContinueWatching(progressRef.current, watchedRef.current),
    [],
  );

  const persistPlayback = useCallback(({
    item,
    mediaType,
    currentTime,
    duration,
    sourceId = null,
    sourceVariant,
    season = null,
    episode = null,
    evidence = null,
    sessionId = null,
    completionVerified = false,
  }: Parameters<LibraryContextType['recordPlayback']>[0]) => {
    const id = item?.id;
    if (id == null || !canPersistVerifiedPlayback(evidence, sessionId)) return;
    const safeCurrent = Math.max(0, Number(currentTime) || 0);
    const safeDuration = Math.max(0, Number(duration) || 0);
    const key = getProgressKey(mediaType, id, season, episode);
    const percent = safeDuration > 0 ? Math.min(100, (safeCurrent / safeDuration) * 100) : null;
    const updatedAt = Date.now();
    const existing = normalizePlaybackProgress(key, progressRef.current[key]);
    const progressRecord: PlaybackProgressV3 = {
      schemaVersion: 3,
      key,
      mediaIdentity: {
        id,
        mediaType,
        title: getLibraryTitle(item),
        year: Number(getLibraryYear(item)) || null,
        season,
        episode,
      },
      presentation: {
        posterPath: item.poster_path || item.posterPath || existing?.presentation.posterPath || null,
        backdropPath: item.backdrop_path || item.backdropPath || existing?.presentation.backdropPath || null,
        seriesTitle: item.series_title || item.seriesTitle || existing?.presentation.seriesTitle || null,
        episodeTitle: item.episode_title || item.episodeTitle || existing?.presentation.episodeTitle || null,
      },
      currentTime: safeCurrent,
      duration: safeDuration,
      percent,
      sourceId,
      ...(sourceVariant ? { sourceVariant } : {}),
      evidence,
      sessionId,
      completed: percent != null && percent >= 90,
      startedAt: existing?.startedAt || updatedAt,
      lastPlayedAt: updatedAt,
    };
    rememberSourcePreference(storage, mediaType, id, { sourceId: sourceId || '', variant: sourceVariant }, evidence, sessionId, updatedAt);
    const nextProgress = { ...progressRef.current, [key]: progressRecord };
    if (completionVerified) {
      if (watchedRef.current[key]) {
        const completedProgress = withoutProgressRecord(nextProgress, key);
        progressRef.current = completedProgress;
        setProgress(completedProgress);
        storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(completedProgress));
      } else {
        const completed = markProgressRecordWatched(nextProgress, watchedRef.current, key, updatedAt);
        if (completed) {
          watchedRef.current = completed.watched;
          progressRef.current = completed.progress;
          setWatched(completed.watched);
          setProgress(completed.progress);
          storage.set(STORAGE_KEYS.WATCHED, JSON.stringify(completed.watched));
          storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(completed.progress));
        }
      }
    } else {
      progressRef.current = nextProgress;
      setProgress(nextProgress);
      storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(nextProgress));
    }
    updateMobileDiagnostics({ lastProgressPersistedAt: updatedAt });

    const historyRecord = {
      ...toLibraryRecord(item, mediaType),
      season,
      episode,
      currentTime: safeCurrent,
      duration: safeDuration,
      sourceId,
      ...(sourceVariant ? { sourceVariant } : {}),
      evidence,
      sessionId,
      lastPlayedAt: updatedAt,
      updatedAt,
    };
    const nextHistory = [
      historyRecord,
      ...historyRef.current.filter((entry) => getProgressKey(
        entry.media_type || mediaType,
        entry.id,
        entry.season,
        entry.episode,
      ) !== key),
    ].slice(0, 250);
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    storage.set(STORAGE_KEYS.HISTORY, JSON.stringify(nextHistory));
    updateMobileDiagnostics({ lastHistoryPersistedAt: updatedAt });
  }, [getProgressKey, storage]);

  const recordPlayback = useCallback((input: Parameters<LibraryContextType['recordPlayback']>[0]) => {
    const id = input.item?.id;
    if (id == null || !canPersistVerifiedPlayback(input.evidence ?? null, input.sessionId ?? null)) return;
    if (!isCurrentBinding()) return;
    if (!canAdmit() && !canPersistRetiringPlayback()) return;
    if (!canWriteLibraryV1(profileId)) {
      const deferred = deferLibraryWriteUntilTransitionReleasedV1(profileId, () => {
        // Reconciliation may have replaced the durable target while playback
        // was fenced. Rebase the deferred event on the post-transition bytes
        // instead of replaying stale React refs over the reconciled library.
        watchedRef.current = safeParse(storage.get(STORAGE_KEYS.WATCHED), {});
        historyRef.current = safeParse(storage.get(STORAGE_KEYS.HISTORY), []);
        progressRef.current = safeParse(storage.get(STORAGE_KEYS.PROGRESS), {});
        setWatched(watchedRef.current);
        setHistory(historyRef.current);
        setProgress(progressRef.current);
        persistPlayback(input);
      }, () => {
        // The opted-in reconciliation owner calls this only while both
        // writer scopes are fenced. Ordinary playback and legacy transitions
        // do not construct a durable payload. No raw stream URLs are captured.
        const observedAt = Date.now();
        const evidence = input.evidence;
        if (evidence !== 'native-video-event' && evidence !== 'provider-video-event' && evidence !== 'provider-message') {
          throw new Error('LIBRARY_DEFERRED_PLAYBACK_UNVERIFIED');
        }
        if (typeof input.sessionId !== 'string' || !/^[1-9]\d*$/.test(String(id))) {
          throw new Error('LIBRARY_DEFERRED_PLAYBACK_UNVERIFIED');
        }
        const item = input.item;
        const isDate = (value: unknown): value is string => {
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const date = new Date(value + 'T00:00:00Z');
          return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
        };
        const metadata = {
          ...(isDate(item.release_date) ? { releaseDate: item.release_date } : {}),
          ...(isDate(item.first_air_date) ? { firstAirDate: item.first_air_date } : {}),
          ...(typeof item.vote_average === 'number' && Number.isFinite(item.vote_average) && item.vote_average >= 0 && item.vote_average <= 10 ? { voteAverage: item.vote_average } : {}),
          ...(Array.isArray(item.genre_ids) && item.genre_ids.length <= 32 && [...item.genre_ids].every((v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0) && new Set(item.genre_ids).size === item.genre_ids.length ? { genreIds: [...item.genre_ids] } : {}),
          ...(typeof item.original_language === 'string' && /^[a-z]{2,3}$/.test(item.original_language) ? { originalLanguage: item.original_language } : {}),
        };
        return {
          eventId: `playback-${observedAt}-${++deferredPlaybackSequence}`,
          profileId, id: Number(id), mediaType: input.mediaType,
          title: getLibraryTitle(item), year: Number(getLibraryYear(item)) || null,
          season: input.season ?? null, episode: input.episode ?? null,
          posterPath: portableDeferredImagePath(item.poster_path || item.posterPath),
          backdropPath: portableDeferredImagePath(item.backdrop_path || item.backdropPath),
          seriesTitle: item.series_title || item.seriesTitle || null,
          episodeTitle: item.episode_title || item.episodeTitle || null,
          currentTime: Math.max(0, Number(input.currentTime) || 0),
          duration: Math.max(0, Number(input.duration) || 0),
          evidence, sessionId: input.sessionId, sourceId: input.sourceId || null,
          sourceVariant: input.sourceVariant ?? null,
          completionVerified: input.completionVerified === true, observedAt,
          ...(Object.keys(metadata).length ? { metadata } : {}),
        };
      });
      if (deferred || !canWriteLibraryV1(profileId)) return;
    }
    if (!isCurrentBinding()) return;
    refreshAfterRelease();
    if (!isCurrentBinding() || (!canAdmit() && !canPersistRetiringPlayback()) || !canWriteLibraryV1(profileId)) return;
    persistPlayback(input);
  }, [persistPlayback, profileId, storage, canAdmit, canPersistRetiringPlayback, isCurrentBinding, refreshAfterRelease]);

  const getPlaybackSourcePreference = useCallback((mediaType: 'movie' | 'tv', id: string | number) => {
    const legacy = mediaType === 'tv' ? getAnimeAffinity(String(id)) : null;
    return resolveSourcePreference(storage, mediaType, id, progressRef.current, historyRef.current,
      legacy ? { sourceId: legacy.providerId, variant: legacy.variant } : null);
  }, [storage]);

  const getPlaybackProgress = useCallback((
    mediaType: 'movie' | 'tv',
    id: string | number,
    season?: number | null,
    episode?: number | null,
  ) => {
    const key = getProgressKey(mediaType, id, season, episode);
    return normalizePlaybackProgress(key, progressRef.current[key]);
  }, [getProgressKey]);

  const enrichPlaybackMetadata = useCallback((key: string): Promise<void> => {
    const existingRequest = metadataRequestsRef.current.get(key);
    if (existingRequest) return existingRequest;
    const completionVersion = getLibraryRuntimeTransitionCompletionVersionV1(profileId);
    const task = (async () => {
      const progressEntry = normalizePlaybackProgress(key, progressRef.current[key]);
      if (!progressEntry) return;
      const { mediaIdentity, presentation } = progressEntry;
      const needsSeries = !presentation.posterPath
        || !presentation.backdropPath
        || (mediaIdentity.mediaType === 'tv' && !presentation.seriesTitle);
      const needsEpisode = mediaIdentity.mediaType === 'tv'
        && mediaIdentity.season != null
        && mediaIdentity.episode != null
        && !presentation.episodeTitle;
      if (!needsSeries && !needsEpisode) return;

      const details = needsSeries
        ? await tmdbFetch<any>(`/${mediaIdentity.mediaType}/${mediaIdentity.id}`).catch(() => null)
        : null;
      const episodeDetails = needsEpisode
        ? await tmdbFetch<any>(`/tv/${mediaIdentity.id}/season/${mediaIdentity.season}/episode/${mediaIdentity.episode}`).catch(() => null)
        : null;
      if (!details && !episodeDetails) return;
      if (!canAdmit()) return;
      if (!canWriteLibraryV1(profileId)) return;
      if (getLibraryRuntimeTransitionCompletionVersionV1(profileId) !== completionVersion) return;

      const latest = normalizePlaybackProgress(key, progressRef.current[key]);
      if (!latest) return;
      const seriesTitle = mediaIdentity.mediaType === 'tv'
        ? details?.name || latest.presentation.seriesTitle || latest.mediaIdentity.title
        : null;
      const nextEntry: PlaybackProgressV3 = {
        ...latest,
        mediaIdentity: {
          ...latest.mediaIdentity,
          title: mediaIdentity.mediaType === 'tv'
            ? seriesTitle || latest.mediaIdentity.title
            : details?.title || latest.mediaIdentity.title,
          year: latest.mediaIdentity.year
            || Number(String(details?.release_date || details?.first_air_date || '').slice(0, 4))
            || null,
        },
        presentation: {
          posterPath: details?.poster_path || latest.presentation.posterPath,
          backdropPath: episodeDetails?.still_path || details?.backdrop_path || latest.presentation.backdropPath,
          seriesTitle,
          episodeTitle: episodeDetails?.name || latest.presentation.episodeTitle,
        },
      };
      const nextProgress = { ...progressRef.current, [key]: nextEntry };
      progressRef.current = nextProgress;
      setProgress(nextProgress);
      storage.set(STORAGE_KEYS.PROGRESS, JSON.stringify(nextProgress));

      const nextHistory = historyRef.current.map((entry) => historyEntryKey(entry) === key ? {
        ...entry,
        title: nextEntry.mediaIdentity.title,
        name: nextEntry.presentation.seriesTitle || entry.name,
        poster_path: nextEntry.presentation.posterPath,
        backdrop_path: nextEntry.presentation.backdropPath,
        episode_title: nextEntry.presentation.episodeTitle,
      } : entry);
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      storage.set(STORAGE_KEYS.HISTORY, JSON.stringify(nextHistory));
    })().finally(() => metadataRequestsRef.current.delete(key));
    metadataRequestsRef.current.set(key, task);
    return task;
  }, [profileId, storage, canAdmit]);

  // Browsing surfaces only subscribe to collection state. Playback progress/history writes
  // must not wake every MediaCard, Hero slide, or Media Detail watched control.
  const visualValue = useMemo<LibraryVisualContextType>(() => ({
    saved,
    watched,
    toggleSave,
    isSaved,
    markWatched,
    markUnwatched,
    isWatched,
    isItemFullyWatched,
    reconcileSeriesWatched,
    markSeasonWatched,
    markSeasonUnwatched,
    isSeasonWatched,
  }), [
    saved,
    watched,
    toggleSave,
    isSaved,
    markWatched,
    markUnwatched,
    isWatched,
    isItemFullyWatched,
    reconcileSeriesWatched,
    markSeasonWatched,
    markSeasonUnwatched,
    isSeasonWatched,
  ]);

  // Player surfaces only need stable ref-backed actions. Keeping these in their own
  // context prevents recordPlayback() from causing the active player to re-render
  // merely because it just persisted progress/history.
  const playbackActionsValue = useMemo<LibraryPlaybackActionsContextType>(() => ({
    recordPlayback,
    getPlaybackProgress,
    getPlaybackSourcePreference,
  }), [recordPlayback, getPlaybackProgress, getPlaybackSourcePreference]);

  const value = {
    saved,
    savedOrder,
    history,
    watched,
    progress,
    toggleSave,
    replaceMyListFromSync,
    replaceWatchedFromSync,
    replaceViewingActivityFromSync,
    isSaved,
    markWatched,
    markUnwatched,
    isWatched,
    isItemFullyWatched,
    reconcileSeriesWatched,
    markSeasonWatched,
    markSeasonUnwatched,
    isSeasonWatched,
    clearHistory,
    removeHistoryEntry,
    removeProgress,
    markProgressWatched,
    getContinueWatching,
    enrichPlaybackMetadata,
    recordPlayback,
    getPlaybackProgress,
    getPlaybackSourcePreference,
  };

  return (
    <LibraryVisualContext.Provider value={visualValue}>
      <LibraryPlaybackActionsContext.Provider value={playbackActionsValue}>
        <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
      </LibraryPlaybackActionsContext.Provider>
    </LibraryVisualContext.Provider>
  );
}

export function useLibrary() {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary must be used within a LibraryProvider');
  return context;
}

export function useLibraryVisual() {
  const context = useContext(LibraryVisualContext);
  if (!context) throw new Error('useLibraryVisual must be used within a LibraryProvider');
  return context;
}

export function useLibraryPlaybackActions() {
  const context = useContext(LibraryPlaybackActionsContext);
  if (!context) throw new Error('useLibraryPlaybackActions must be used within a LibraryProvider');
  return context;
}
