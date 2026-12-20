import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  useCallback,
  useMemo,
} from "react";
import {
  tmdbFetch,
  imgUrl,
  getDesktopSourceUrl,
  sourceSupportsProgress,
  sourceProgressViaFrames,
  sourceIsAsync,
  getSourceResumeParams,
  normalizeSelectableSourceId,
  fetchAnilistData,
  cleanAnilistDescription,
  isAnimeContent,
  NON_ANIME_DEFAULT_SOURCE,
  NEEDS_INTERCEPT,
  getNextNonAsyncSource,
  getNextHealthyNonAsyncSource,
} from "../../../services/tmdb";
import {
  PlayIcon,
  BookmarkIcon,
  BookmarkFillIcon,
  BackIcon,
  StarIcon,
  FilmIcon,
  DownloadIcon,
  WatchedIcon,
  TrailerIcon,
  RatingShieldIcon,
  RatingLockIcon,
  SourceIcon,
  ShieldBlockIcon,
  PopOutIcon,
  MiniPlayerIcon,
} from "../../../components/common/Icons";
import DownloadModal from "../../../components/DownloadModal";
import TrailerModal from "../../../components/TrailerModal";
import BlockedStatsModal from "../../../components/BlockedStatsModal";
import { formatDate } from "../../../shared/utils/date";
import { useBlockedStats } from "../../../shared/utils/useBlockedStats";
import MediaCard from "../../../components/media/MediaCard";
import { setupAmbientGlow } from "../../../shared/utils/playerAmbient";
import {
  storage,
  STORAGE_KEYS,
  getFailoverSource,
  setFailoverSource,
  clearFailoverSource,
} from "../../../services/settingsStore";
import {
  fetchMovieRating,
  isRestricted,
  getAgeLimitSetting,
  getRatingCountry,
} from "../../../shared/utils/ageRating";
import { useMovieWebview } from "./useMovieWebview";
import { getReadyWebContentsId } from "../../player/services/webviewLifecycle";
import { createStartPlaybackIntent } from "../../player/services/playbackIntent";
import { useTitleCredits } from "../../../shared/hooks/useTitleCredits";
import { useDesktopTrailerDiscovery } from "../../trailers/hooks/useDesktopTrailerDiscovery";
import { useDownloadCandidatePreflight } from "../../player/hooks/useDownloadCandidatePreflight";
import { beginDownloadSourceScope, restoreDownloadSource } from "../../player/services/downloadSourceScope";
import { initialDownloadSource } from "../../player/services/downloadSourceRecovery";
import { useDownloadSourceRecovery } from "../../player/hooks/useDownloadSourceRecovery";
import { useStreamCapture } from "../../player/hooks/useStreamCapture";
import { useDesktopAnime } from '../../anime/hooks/useDesktopAnime';
import { isDesktopAnimeSource, getAnimePreference } from '../../anime/services/animePreferences';
import { getPreferredSource } from "../../player/services/sourceAffinity";

export function useMovieController({
  item,
  apiKey,
  playerSettings,
  onSave,
  isSaved,
  isSavedItem,
  onHistory,
  progress,
  saveProgress,
  onBack,
  onSettings,
  onDownloadStarted,
  watched,
  onMarkWatched,
  onMarkUnwatched,
  downloads,
  onGoToDownloads,
  onSelect,
  onOpenMiniPlayer,
  onPlay,
  onPlaybackSession,
}) {
const [details, setDetails] = useState(null);
  const { cast, keyCrew, loading: creditsLoading } = useTitleCredits({ mediaType: "movie", mediaId: item.id, apiKey });
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [downloadTarget, setDownloadTarget] = useState(null);
  const [downloadResolutionActive, setDownloadResolutionActive] = useState(false);
  const [downloadResolutionError, setDownloadResolutionError] = useState("");
  const [downloadConsent, setDownloadConsent] = useState(null);
  const [downloadCaptureNonce, setDownloadCaptureNonce] = useState(0);
  const [verifiedDownloadCandidateId, setVerifiedDownloadCandidateId] = useState("");
  const downloadRecoveryRef = useRef({ handledSession: null, lastFailure: null });
  const downloadResolutionPreflightRef = useRef(new Set());
  const [showTrailer, setShowTrailer] = useState(false);
  const [m3u8Url, setM3u8Url] = useState(null);
  const [m3u8Context, setM3u8Context] = useState(null);
  const [captureSessionId, setCaptureSessionId] = useState(null);
  const [interceptedSubs, setInterceptedSubs] = useState([]);
  const [playerSource, setPlayerSource] = useState(
    () => (isAnimeContent(item) ? getAnimePreference("movie", item.id).sourceId : getPreferredSource("movie", item.id)),
  );
  const affinitySourceRef = useRef(playerSource);
  useEffect(() => {
    const preferred = (isAnimeContent(item) ? getAnimePreference("movie", item.id).sourceId : getPreferredSource("movie", item.id));
    affinitySourceRef.current = preferred;
    setPlayerSource(preferred);
  }, [item.id]);
  const [ambientColor, setAmbientColor] = useState("");
  const [ambientGlowEnabled, setAmbientGlowEnabled] = useState(
    () => (storage.get(STORAGE_KEYS.AMBIENT_PROFILE) || (storage.get(STORAGE_KEYS.AMBIENT_GLOW) === false ? "off" : "balanced")) !== "off",
  );
  const autoplayDoneRef = useRef(false);



  // Accent colour + subtitle lang come from App-level state (via props),
  // so they are always fresh after Settings save without any extra storage reads.
  const playerAccentColor = playerSettings?.accentColor ?? null;
  const playerSubLang = playerSettings?.subtitleLang ?? null;
  const progressViaFrames = useMemo(
    () => sourceProgressViaFrames(playerSource),
    [playerSource],
  );
  const [showSourceMenu, setShowSourceMenu] = useState(false);
  const [dubMode, setDubMode] = useState(
    () => storage.get(STORAGE_KEYS.ALLMANGA_DUB_MODE) || "sub",
  );
  const [anilistData, setAnilistData] = useState(null);
  const [menuPos, setMenuPos] = useState(null);
  const sourceRef = useRef(null);
  const playerWrapRef = useRef(null);
  const webviewRef = useRef(null);
  const switchingToMiniPlayerRef = useRef(false);
  const [voiceBoost, setVoiceBoost] = useState(() => !!storage.get("voiceBoostEnabled"));
  // Always-current refs for interval callbacks, avoids stale closures without restarting the interval
  const saveProgressRef = useRef(saveProgress);
  saveProgressRef.current = saveProgress;
  const onMarkWatchedRef = useRef(onMarkWatched);
  onMarkWatchedRef.current = onMarkWatched;
  // AllManga async URL resolution
  const [resolvedPlayerUrl, setResolvedPlayerUrl] = useState(null);
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  // Refs mirror the above so the resolve-effect can guard without stale closures
  const resolvingUrlRef = useRef(false);
  const resolvedPlayerUrlRef = useRef(null);
  const [collection, setCollection] = useState(null); // { name, parts }
  // Webview loading overlay
  const [webviewLoading, setWebviewLoading] = useState(false);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [playerControlsVisible, setPlayerControlsVisible] = useState(true);
  const playerIdleTimerRef = useRef(null);
  // pipOpen=true: main webview shows about:blank, pop-out window has the real player
  const [pipOpen, setPipOpen] = useState(false);
  const pipUrlRef = useRef(null); // URL to restore when pop-out closes
  const pipWebContentsIdRef = useRef(null); // cached WebContents ID of the pop-out window
  const [showResumePrompt, setShowResumePrompt] = useState(false);
  const [resumeTime, setResumeTime] = useState(0);
  const initialSeekDoneRef = useRef(false);
  const playbackIntentRef = useRef({ type: "fresh", position: 0 });
  const [showFailoverPrompt, setShowFailoverPrompt] = useState(false);
  const failoverTimeoutRef = useRef(null);

  const revealPlayerControls = useCallback(() => {
    setPlayerControlsVisible(true);
    clearTimeout(playerIdleTimerRef.current);
    if (!playing || webviewLoading || showSourceMenu || resolveError || pipOpen) return;
    playerIdleTimerRef.current = setTimeout(() => {
      setPlayerControlsVisible(false);
    }, 2400);
  }, [playing, webviewLoading, showSourceMenu, resolveError, pipOpen]);

  useEffect(() => {
    revealPlayerControls();
    return () => clearTimeout(playerIdleTimerRef.current);
  }, [revealPlayerControls]);

  // Derived: detect anime before any effects so effects can use it
  const isAnime = useMemo(
    () => isAnimeContent(item, details),
    [item.id, details],
  );
  const [downloaderFolder, setDownloaderFolder] = useState(
    () => storage.get("downloaderFolder") || "",
  );

  // Blocked request stats
  const {
    sessionTotal: blockedSession,
    alltimeTotal: blockedAlltime,
    showModal: showBlockedModal,
    setShowModal: setShowBlockedModal,
    getSessionDomains: getBlockedDomains,
  } = useBlockedStats(item.id);

  // Age rating
  const [rating, setRating] = useState({ cert: null, minAge: null });
  const ageLimitSetting = useMemo(() => getAgeLimitSetting(storage), []);
  const ratingCountry = useMemo(() => getRatingCountry(storage), []);
  const restricted = isRestricted(rating.minAge, ageLimitSetting);

  const lastKnownTimeRef = useRef(0);
  const anime = useDesktopAnime({ item, detail: details, type: 'movie', isAnime, sourceId: playerSource,
    setSourceId: setPlayerSource, variant: dubMode, setVariant: setDubMode, playing, apiKey,
    affinitySourceRef, playbackIntentRef, lastKnownTimeRef, initialSeekDoneRef,  });
  const getPlaybackUrl = (...args) => isDesktopAnimeSource(args[0]) ? anime.url : getDesktopSourceUrl(...args);
  const progressKey = `movie_${item.id}`;
  const pct = progress[progressKey] || 0;
  const isWatched = !!watched?.[progressKey];
  const hasProgress = pct > 0;

  // ── Derived display values (must be declared before any callbacks that use them) ──
  const d = details || item;
  const title = d.title || d.name;
  const { candidates: trailerCandidates, loading: trailerLoading } = useDesktopTrailerDiscovery({
    mediaId: item.id,
    mediaType: "movie",
    apiKey,
    details: d,
    visible: showTrailer,
  });
  const year = (d.release_date || "").slice(0, 4);
  const mediaName = `${title}${year ? " (" + year + ")" : ""}`;
  const handleLibrarySave = useCallback(() => {
    onSave?.({ ...item, ...d, media_type: "movie" });
  }, [d, item, onSave]);

  useEffect(() => {
    if (!playing || pipOpen || downloadResolutionActive) return;
    const url = sourceIsAsync(playerSource)
      ? resolvedPlayerUrl
      : getPlaybackUrl(playerSource, "movie", { tmdbId: item.id, imdbId: d.imdb_id }, null, null, getSourceResumeParams(playerSource, storage.get("dlTime_" + progressKey), "movie"), playerAccentColor, playerSubLang);
    if (!url || url === "about:blank") {
      if (anime.active) onPlaybackSession?.({animeIdentityPending:true,sourceId:playerSource,mediaType:'movie',mediaId:item.id});
      return;
    }
    const playerRect = playerWrapRef.current?.getBoundingClientRect?.();
    onPlaybackSession?.({
      id: `movie:${item.id}:${playerSource}`,
      mediaType: "movie",
      mediaId: item.id,
      mediaIdentity: { mediaType: "movie", mediaId: item.id },
      sourceId: playerSource,
      url,
      playbackUrl: url,
      title,
      item,
      webContentsId: getReadyWebContentsId(webviewRef.current),
      playerRect: playerRect ? {
        left: playerRect.left,
        top: playerRect.top,
        width: playerRect.width,
        height: playerRect.height,
      } : null,
      currentTime: Number(storage.get("dlTime_" + progressKey)) || 0,
      updatedAt: Date.now(),
    });
  }, [anime.url, playing, pipOpen, downloadResolutionActive, resolvedPlayerUrl, playerSource, webviewLoading, item.id, title, onPlaybackSession]);

  const { watchedSecs, totalSecs, displayPct, progressLabel } = useMemo(() => {
    const watchedSecs = storage.get("dlTime_" + progressKey) || 0;
    const totalSecs = d?.runtime ? d.runtime * 60 : 0;
    const derivedPct =
      watchedSecs > 0 && totalSecs > 0
        ? Math.floor((watchedSecs / totalSecs) * 100)
        : 0;
    const displayPct = pct > 0 ? pct : derivedPct;
    const fmt = (s) => {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = Math.floor(s % 60);
      return h > 0
        ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
        : `${m}:${String(sec).padStart(2, "0")}`;
    };
    const progressLabel =
      watchedSecs > 0 && totalSecs > 0
        ? `${fmt(watchedSecs)} / ${fmt(totalSecs)}`
        : watchedSecs > 0
          ? fmt(watchedSecs)
          : displayPct > 0
            ? `${displayPct}%`
            : null;
    return { watchedSecs, totalSecs, displayPct, progressLabel };
  }, [progressKey, pct, d?.runtime]);

  // Read threshold from settings (default 20s), stable across renders
  const [watchedThreshold] = useState(
    () => storage.get("watchedThreshold") ?? 20,
  );

  // Ref to prevent double-marking
  const autoMarkedRef = useRef(false);
  // Tracks last known playback position, used to detect resolution-change resets

  // Timestamp until which we ignore reset detection (post-seekback cooldown)
  const seekBackCooldownRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    tmdbFetch(`/movie/${item.id}`, apiKey)
      .then((d) => {
        if (mounted) {
          setDetails(d);
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) {
          setDetails(item);
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey]);

  useEffect(() => {
    let mounted = true;
    fetchMovieRating(item.id, apiKey, ratingCountry).then((r) => {
      if (mounted) setRating(r);
    });
    return () => {
      mounted = false;
    };
  }, [item.id, apiKey, ratingCountry]);

  // Autoplay hook
  useEffect(() => {
    autoplayDoneRef.current = false;
  }, [item.id]);


  // Ambient glow settings sync
  useEffect(() => {
    const handler = () => {
      setAmbientGlowEnabled((storage.get(STORAGE_KEYS.AMBIENT_PROFILE) || (storage.get(STORAGE_KEYS.AMBIENT_GLOW) === false ? "off" : "balanced")) !== "off");
    };
    window.addEventListener("orion:player-settings-changed", handler);
    return () => {
      window.removeEventListener("orion:player-settings-changed", handler);
    };
  }, []);

  // Ambient glow hook
  useEffect(() => {
    if (!playing || !ambientGlowEnabled || playerFullscreen) {
      setAmbientColor("");
      return;
    }
    const wv = webviewRef.current;
    const wrap = playerWrapRef.current;
    if (!wv || !wrap) return;

    const cleanup = setupAmbientGlow(wv, (colorDataUrl) => {
      setAmbientColor(colorDataUrl);
    }, { captureElement: wrap });

    return () => {
      cleanup();
    };
  }, [playing, resolvedPlayerUrl, playerSource, ambientGlowEnabled, playerFullscreen]);

  // Fetch movie collection (sequels/prequels)
  useEffect(() => {
    setCollection(null);
    if (!details?.belongs_to_collection?.id) return;
    let mounted = true;
    tmdbFetch(`/collection/${details.belongs_to_collection.id}`, apiKey)
      .then((data) => {
        if (!mounted) return;
        const parts = (data.parts || [])
          .map((p) => ({ ...p, media_type: "movie" }))
          .sort((a, b) =>
            (a.release_date || "").localeCompare(b.release_date || ""),
          );
        if (parts.length > 1) {
          setCollection({ name: data.name, parts });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [details?.belongs_to_collection?.id, apiKey]);

  // Reset m3u8 URL, subtitle URL and source menu whenever the movie or source changes
  useEffect(() => {
    setM3u8Url(null);
    setInterceptedSubs([]);
    setShowSourceMenu(false);
    setAnilistData(null);
    resolvedPlayerUrlRef.current = null;
    setResolvedPlayerUrl(null);
    resolvingUrlRef.current = false;
    setResolvingUrl(false);
    setResolveError(null);
    initialSeekDoneRef.current = false;
    setWebviewLoading(true); // instantly blank the player on every source/item switch
  }, [item.id, playerSource, dubMode]);

  // Fetch AniList data. Desktop uses the qualified source policy for every title;
  // an informational display tag must never be treated as an anime-only flag.
  useEffect(() => {
    let mounted = true;
    if (isAnime) {
      fetchAnilistData(item.title || item.name, "ANIME", item.id).then(
        (data) => {
          if (mounted && data) setAnilistData(data);
        },
      );
    }
    return () => {
      mounted = false;
    };
  }, [item.id, isAnime]);

  useEffect(() => {
    const normalized = normalizeSelectableSourceId(playerSource, { mediaType: "movie", anime: isAnime });
    if (normalized !== playerSource) setPlayerSource(normalized);
  }, [downloadTarget, downloadResolutionError, playerSource, isAnime]);

  const selectPlayerSource = useCallback((sourceId) => {
    if (downloadResolutionActive) return false;
    const next = normalizeSelectableSourceId(sourceId, { mediaType: "movie", anime: isAnime });
    if (next === playerSource) return false;
    const verifiedPosition = Math.max(
      0,
      Number(lastKnownTimeRef.current)
        || Number(storage.get("dlTime_" + progressKey))
        || 0,
    );
    playbackIntentRef.current = createStartPlaybackIntent({ time: verifiedPosition });
    initialSeekDoneRef.current = false;
    anime.choose(next);
    affinitySourceRef.current = next;
    setPlayerSource(next);
    setDownloadTarget(null);
    setDownloadResolutionError("");
    return true;
  }, [downloadResolutionActive, playerSource, progressKey, isAnime, anime.choose]);

  // Resolve AllManga movie URL via main-process IPC
  useEffect(() => {
    if (!playing) return;
    const epKey = `movie_${item.id}_${dubMode}`;

    // Auto-failover: if a previous attempt taught us AllManga doesn't have
    // this title, skip straight to the cached fallback source.
    if (sourceIsAsync(playerSource)) {
      const cached = getFailoverSource(epKey);
      if (cached && cached !== playerSource) {
        setM3u8Url(null);
        setInterceptedSubs([]);
        resolvedPlayerUrlRef.current = null;
        setResolvedPlayerUrl(null);
        resolvingUrlRef.current = false;
        setResolvingUrl(false);
        setResolveError(null);
        setPlayerSource(cached);
        return;
      }
    }

    if (!sourceIsAsync(playerSource)) return;
    if (!window.electron?.resolveAllManga) {
      setResolveError("Orion's desktop bridge is unavailable. Restart Orion and try again.");
      return;
    }
    // Use refs as guards
    if (resolvedPlayerUrlRef.current || resolvingUrlRef.current) return;
    resolvingUrlRef.current = true;
    setResolvingUrl(true);
    setResolveError(null);
    const startTime = storage.get("dlTime_" + progressKey) || 0;
    let mounted = true;
    window.electron
      .resolveAllManga({
        title,
        seasonNumber: 1,
        episodeNumber: 1,
        isMovie: true,
        translationType: dubMode,
      })
      .then((res) => {
        if (!mounted) return;
        if (res?.ok && res.url) {
          clearFailoverSource(epKey);
          if (res.isDirectMp4 !== undefined) {
            window.electron
              .setPlayerVideo({
                url: res.url,
                referer: res.referer || "https://allmanga.to",
                startTime,
              })
              .then((r) => {
                if (!mounted) return;
                resolvedPlayerUrlRef.current = r.playerUrl;
                setResolvedPlayerUrl(r.playerUrl);
                setM3u8Url(res.url);
              })
              .catch(() => {
                if (mounted) setResolveError("Failed to start local player");
              });
          } else {
            resolvedPlayerUrlRef.current = res.url;
            setResolvedPlayerUrl(res.url);
          }
        } else {
          // AllManga doesn't have this title → switch to the next source
          // automatically and remember the choice for next time.
          const next = getNextHealthyNonAsyncSource(playerSource);
          if (next) {
            setFailoverSource(epKey, next);
            setM3u8Url(null);
            setInterceptedSubs([]);
            resolvedPlayerUrlRef.current = null;
            setResolvedPlayerUrl(null);
            setResolveError(null);
            setPlayerSource(next);
          } else {
            setResolveError(res?.error || "Movie not found on AllManga");
          }
        }
      })
      .catch((e) => {
        if (mounted) setResolveError(e.message || "Error");
      })
      .finally(() => {
        if (mounted) {
          resolvingUrlRef.current = false;
          setResolvingUrl(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [playing, playerSource, dubMode]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onM3u8Found((payload) => {
      if (downloadResolutionActive && (!captureSessionId || payload?.sessionId !== captureSessionId)) return;
      if (captureSessionId && payload?.sessionId && payload.sessionId !== captureSessionId) return;
      const url = typeof payload === "string" ? payload : payload?.url || payload?.displayUrl;
      if (!url) return;
      setM3u8Url((prev) => (prev !== url ? url : prev));
      setM3u8Context(typeof payload === "string" ? { url } : payload);
    });
    return () => window.electron.offM3u8Found(handler);
  }, [captureSessionId, downloadResolutionActive]);

  // Close source dropdown on scroll or click-outside
  useEffect(() => {
    if (!showSourceMenu) return;
    const close = (event) => {
      if (event?.target?.closest?.(".source-dropdown--anime")) return;
      setShowSourceMenu(false);
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    const handleClick = (e) => {
      if (
        sourceRef.current?.contains(e.target) ||
        e.target.closest(".source-dropdown")
      )
        return;
      close();
    };
    document.addEventListener("mousedown", handleClick);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("mousedown", handleClick);
    };
  }, [showSourceMenu]);

  useEffect(() => {
    if (!window.electron) return;
    const handler = window.electron.onSubtitleFound(({ url, lang, contentType }) => {
      // Main-process MIME classification also supports extensionless WebVTT.
      if (!url || (!url.toLowerCase().includes(".vtt") && !String(contentType).toLowerCase().includes("vtt"))) return;
      setInterceptedSubs((prev) => {
        const filtered = prev.filter((s) => s.lang !== lang);
        return [...filtered, { url, lang: lang || "unknown" }];
      });
    });
    return () => window.electron.offSubtitleFound(handler);
  }, []);

    const { handleFailoverNextSource, handlePlay, startMovieDownloadResolution, startMoviePlayback, voiceBoostState } = useMovieWebview({
    anime, affinitySourceRef,
    autoMarkedRef, autoplayDoneRef, d, downloadResolutionActive, dubMode, failoverTimeoutRef, initialSeekDoneRef, playbackIntentRef, isWatched, item, lastKnownTimeRef, loading, onHistory, onMarkWatchedRef, onPlay, pipUrlRef, pipWebContentsIdRef, playerSource, playerWrapRef, playing, progressKey, progressViaFrames, resolvedPlayerUrlRef, resolvingUrlRef, saveProgress, saveProgressRef, seekBackCooldownRef, setInterceptedSubs, setM3u8Url, setPipOpen, setPlayerFullscreen, setPlayerSource, setPlaying, setResolveError, setResolvedPlayerUrl, setResolvingUrl, setResumeTime, setShowFailoverPrompt, setShowResumePrompt, setWebviewLoading, switchingToMiniPlayerRef, voiceBoost, watchedThreshold, webviewLoading, webviewRef
  });

  const handleSetDownloaderFolder = useCallback((folder) => {
    setDownloaderFolder(folder);
    storage.set("downloaderFolder", folder);
  }, []);

  const openDownload = useCallback((requestedSource) => {
    const source = initialDownloadSource("movie", typeof requestedSource === "string" ? requestedSource : playerSource, typeof requestedSource !== "string");
    if (!source) {
      setDownloadResolutionError("Choose a download-capable source and retry.");
      return;
    }
    downloadRecoveryRef.current = beginDownloadSourceScope(playerSource, downloadTarget ? downloadRecoveryRef.current : null, false);
    downloadRecoveryRef.current.attempted = new Set([source.id]);
    downloadRecoveryRef.current.lockedSource = typeof requestedSource === "string" && requestedSource ? source.id : null;
    setDownloadConsent(null);
    setPlaying(false);
    setPlayerSource(source.id);
    setDownloadResolutionError("");
    setVerifiedDownloadCandidateId("");
    downloadResolutionPreflightRef.current = new Set();
    setCaptureSessionId(null);
    setM3u8Url(null);
    setM3u8Context(null);
    setDownloadTarget({
      key: `movie:${item.id}:${source.id}`,
      mediaType: "movie",
      mediaId: item.id,
      tmdbId: item.id,
      imdbId: d?.imdb_id || null,
      title,
      season: null,
      episode: null,
      providerSeason: null,
      providerEpisode: null,
      sourceId: source.id,
      translationType: dubMode,
    });
    setDownloadResolutionActive(true);
    setShowDownload(false);
  }, [d?.imdb_id, dubMode, item.id, playerSource, title]);

  // Keep the live playback and capture session untouched for Player Download.
  const openDownloadFromPlayer = useCallback(() => {
    setDownloadResolutionError("");
    setVerifiedDownloadCandidateId("");
    setShowDownload(true);
  }, []);

  const closeDownload = useCallback(() => {
    if (downloadTarget) setPlaying(false);
    if (downloadTarget) setPlayerSource(restoreDownloadSource(downloadRecoveryRef.current, playerSource));
    setDownloadConsent(null);
    setShowDownload(false);
    setDownloadResolutionActive(false);
    setDownloadResolutionError("");
    setVerifiedDownloadCandidateId("");
    setDownloadTarget(null);
  }, [downloadTarget, playerSource, isAnime]);

  const failDownloadResolution = useCallback((message) => {
    if (downloadTarget) setPlayerSource(restoreDownloadSource(downloadRecoveryRef.current, playerSource));
    setDownloadConsent(null);
    setDownloadResolutionActive(false);
    setPlaying(false);
    setShowDownload(false);
    setVerifiedDownloadCandidateId("");
    setDownloadTarget(null);
    setDownloadResolutionError((typeof message === "string" ? message : message?.error) || "No downloadable stream was found. Try another source.");
  }, [downloadTarget, playerSource]);
  const handleCaptureFailure = useCallback((failure) => {
    if (downloadResolutionActive) failDownloadResolution(failure);
  }, [downloadResolutionActive, failDownloadResolution]);
  useStreamCapture({
    mediaIdentity: { mediaType: "movie", mediaId: downloadTarget?.mediaId ?? item.id,
    },
    sourceId: playerSource, captureKey: downloadTarget?.key, captureNonce: downloadCaptureNonce, webviewRef,
    onSession: setCaptureSessionId, setCandidateUrl: setM3u8Url, setCandidateContext: setM3u8Context, onFailure: handleCaptureFailure,
  });
  const { answerConsent: answerDownloadConsent } = useDownloadSourceRecovery({
    mediaType: "movie", sourceId: playerSource, captureSessionId, active: downloadResolutionActive,
    recoveryRef: downloadRecoveryRef, consent: downloadConsent, setConsent: setDownloadConsent, fail: failDownloadResolution,
    setCandidateContext: setM3u8Context, setCandidateUrl: setM3u8Url, setVerifiedCandidateId: setVerifiedDownloadCandidateId,
    setCaptureSessionId, setCaptureNonce: setDownloadCaptureNonce, setTarget: setDownloadTarget, setPlayerSource, setPlaying,
  });

  useEffect(() => {
    if (
      !downloadResolutionActive ||
      !downloadTarget ||
      downloadConsent ||
      showDownload ||
      playing ||
      !captureSessionId
    ) {
      return;
    }
    startMovieDownloadResolution();
  }, [
    captureSessionId,
    downloadResolutionActive,
    downloadTarget,
    downloadConsent,
    playing,
    showDownload,
    startMovieDownloadResolution,
  ]);

  useDownloadCandidatePreflight({
    active: downloadResolutionActive, target: downloadTarget, playing, captureSessionId,
    preflightRef: downloadResolutionPreflightRef,
    recoveryRef: downloadRecoveryRef, onVerified: setVerifiedDownloadCandidateId,
    setActive: setDownloadResolutionActive, setPlaying, setShowDownload, onFailure: failDownloadResolution,
  });

  // Prefer AniList metadata for anime when available
  const displayOverview =
    isAnime && anilistData?.description
      ? cleanAnilistDescription(anilistData.description)
      : d.overview;
  const displayScore =
    isAnime && anilistData?.averageScore
      ? (anilistData.averageScore / 10).toFixed(1)
      : d.vote_average > 0
        ? d.vote_average.toFixed(1)
        : null;
  const displayGenres =
    isAnime && anilistData?.genres?.length
      ? anilistData.genres.map((g, i) => ({ id: i, name: g }))
      : d.genres || [];

  // Unreleased detection
  const isUnreleased = useMemo(() => {
    if (!d.release_date) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(d.release_date) > today;
  }, [d.release_date]);

  // Check if this movie is already downloaded or currently downloading
  const movieDownload = (downloads || []).find(
    (dl) =>
      dl.mediaType === "movie" &&
      (dl.tmdbId === item.id || dl.mediaId === item.id) &&
      (dl.status === "completed" ||
        dl.status === "local" ||
        dl.status === "downloading"),
  );

  const formatResumeTime = (seconds) => {
    const safe = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
      : `${m}:${String(s).padStart(2, "0")}`;
  };

    const viewModel = { ambientColor, blockedAlltime, blockedSession, closeDownload, collection, d, displayGenres, downloadResolutionActive, downloadTarget, displayOverview, displayPct, displayScore, downloaderFolder, dubMode, formatResumeTime, getBlockedDomains, handleFailoverNextSource, handlePlay, handleSetDownloaderFolder, hasProgress, interceptedSubs, isSaved, isSavedItem, isUnreleased, isWatched, item, m3u8Context, m3u8Url, mediaName, menuPos, movieDownload, onBack, onDownloadStarted, openDownload, openDownloadFromPlayer, onGoToDownloads, onMarkUnwatched, onMarkWatched, onOpenMiniPlayer, onSave: handleLibrarySave, onSelect, onSettings, pipOpen, pipUrlRef, playerAccentColor, playerControlsVisible, playerFullscreen, playerSource, playerSubLang, playerWrapRef, playing, progress, progressKey, progressLabel, rating, resolveError, resolvedPlayerUrl, resolvedPlayerUrlRef, resolvingUrl, resolvingUrlRef, restricted, resumeTime, revealPlayerControls, saveProgress, selectPlayerSource, setDubMode, setInterceptedSubs, setM3u8Url, setMenuPos, setPlayerSource, setResolveError, setResolvedPlayerUrl, setResolvingUrl, setShowBlockedModal, setShowDownload, setShowResumePrompt, setShowSourceMenu, setShowTrailer, setVoiceBoost, showBlockedModal, showDownload, showFailoverPrompt, showResumePrompt, showSourceMenu, showTrailer, sourceRef, startMoviePlayback, switchingToMiniPlayerRef, title, trailerCandidates, trailerLoading, voiceBoost, watched, webviewLoading, webviewRef };
    viewModel.anime = anime;
    viewModel.getPlaybackUrl = getPlaybackUrl;
    viewModel.isAnime = isAnime;
    viewModel.cast = cast;
    viewModel.keyCrew = keyCrew;
    viewModel.creditsLoading = creditsLoading;
    viewModel.captureSessionId = captureSessionId;
    viewModel.downloadConsent = downloadConsent;
    viewModel.answerDownloadConsent = answerDownloadConsent;
    viewModel.downloadResolutionError = downloadResolutionError;
    viewModel.verifiedDownloadCandidateId = verifiedDownloadCandidateId;
    viewModel.prepareDownloadSource = openDownload;
    viewModel.voiceBoostState = voiceBoostState;
    return viewModel;
}
