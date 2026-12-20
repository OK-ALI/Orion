import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DesktopPageHeader from "../../components/common/DesktopPageHeader";
import OrionGuideModal from "../../components/common/OrionGuideModal";
import { SettingsIcon, SearchIcon, ExternalLinkIcon, WarningIcon } from "../../components/common/Icons";
import { REGION_PRESETS, SUBFILTER_PRESETS } from "../../shared/utils/discoverRegions";
import {
  GLIMPSE_PREFS_EVENT,
  GLIMPSE_SCENE_CHANNELS,
  buildTasteProfile,
  markDeadClip,
  rankGlimpseReels,
  readDeadClips,
  readGlimpseLikes,
  readGlimpsePrefs,
  saveGlimpseLikes,
  saveGlimpsePrefs,
} from "./glimpseDesktopIntelligence";
import {
  GLIMPSE_MOVIE_GENRES,
  GLIMPSE_TV_GENRES,
  createGlimpseWrapperUrl,
  fetchSceneHubBatch,
  fetchTmdbGlimpseBatch,
  glimpseFailureMessage,
  resolveSceneEntryToTmdb,
} from "./glimpseDesktopCatalog";
import "./glimpse.css";

const DEFAULT_FILTERS = Object.freeze({
  type: "all",
  genre: null,
  region: "all",
  subfilter: "all",
  year: "",
  rating: "0",
});

export default function GlimpsePage({
  apiKey = "",
  onNavigate,
  saved = [],
  watched = {},
  offline = false,
}) {
  const webviewRef = useRef(null);
  const restoredPositionRef = useRef(false);
  const resolvedHubAttemptedRef = useRef(new Set());
  const [prefs, setPrefs] = useState(() => readGlimpsePrefs());
  const [tab, setTab] = useState(() => {
    const initial = readGlimpsePrefs();
    return initial.rememberPosition && initial.position?.tab ? initial.position.tab : "discover";
  });
  const [hubId, setHubId] = useState("all");
  const [hubMode, setHubMode] = useState("orion"); // "orion" | "hub"
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_FILTERS }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [queries, setQueries] = useState({ discover: "", liked: "" });
  const [submittedQueries, setSubmittedQueries] = useState({ discover: "", liked: "" });
  const [muted, setMuted] = useState(() => readGlimpsePrefs().startMuted);
  const [index, setIndex] = useState(0);
  const [reels, setReels] = useState([]);
  const [hubReels, setHubReels] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [playerState, setPlayerState] = useState("loading"); // loading | playing | paused | error
  const [playerError, setPlayerError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [likes, setLikes] = useState(() => readGlimpseLikes());
  const [deadClips, setDeadClips] = useState(() => readDeadClips());
  const [showGuide, setShowGuide] = useState(false);
  const [sessionSeed] = useState(() => ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1);

  const activeQuery = queries[tab] || "";
  const activeSubmittedQuery = submittedQueries[tab] || "";
  const activeSort = prefs.sorts?.[tab] || "manual";

  // Keep live in sync when changed from Settings -> Glimpse
  useEffect(() => {
    const sync = (event) => {
      const next = event?.detail || readGlimpsePrefs();
      setPrefs(next);
    };
    window.addEventListener(GLIMPSE_PREFS_EVENT, sync);
    return () => window.removeEventListener(GLIMPSE_PREFS_EVENT, sync);
  }, []);

  const genreOptions = useMemo(
    () => (filters.type === "tv" ? GLIMPSE_TV_GENRES : GLIMPSE_MOVIE_GENRES),
    [filters.type],
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.type !== "all") count += 1;
    if (filters.genre) count += 1;
    if (filters.region !== "all") count += 1;
    if (filters.year) count += 1;
    if (filters.rating !== "0") count += 1;
    return count;
  }, [filters]);

  const loadOrionFeed = useCallback(async (targetPage = 1, append = false) => {
    if (offline) {
      setError("You're offline. Streaming clips requires a connection, while Liked keeps your saved titles locally.");
      return;
    }
    if (!apiKey) {
      setError("Glimpse needs Orion's metadata service to load movies, series, and anime.");
      return;
    }
    const controller = new AbortController();
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const result = await fetchTmdbGlimpseBatch({
        apiKey,
        filters,
        query: submittedQueries.discover,
        page: targetPage,
        signal: controller.signal,
      });
      setHasMore(result.hasMore);
      setPage(targetPage);
      setReels((prev) => {
        if (!append) return result.reels;
        const seen = new Set(prev.map((r) => r.videoKey));
        return [...prev, ...result.reels.filter((r) => !seen.has(r.videoKey))];
      });
      if (!append) setIndex(0);
      if (!append && result.reels.length === 0) {
        setError("No matching clips found. Try clearing filters or picking another search.");
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError("Could not load Glimpse right now. Check your connection and retry.");
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [apiKey, filters, offline, submittedQueries.discover]);

  const loadSceneHubs = useCallback(async () => {
    if (offline) {
      setError("You're offline. Your Liked clips remain saved on this device.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const entries = await fetchSceneHubBatch({ hubId, apiKey });
      setHubReels(entries);
      setIndex(0);
      if (entries.length === 0) {
        setError("Could not reach this YouTube Scene Hub right now. Try All hubs or Retry.");
      }
    } catch {
      setError("Could not load Scene Hubs right now. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [apiKey, hubId, offline]);

  useEffect(() => {
    if (tab !== "discover") return;
    if (hubMode === "hub") void loadSceneHubs();
    else void loadOrionFeed(1, false);
  }, [hubMode, loadOrionFeed, loadSceneHubs, tab]);

  const profile = useMemo(
    () => buildTasteProfile(likes, saved, watched, prefs.useLibrary),
    [likes, prefs.useLibrary, saved, watched],
  );

  const visibleList = useMemo(() => {
    if (tab === "liked") {
      const needle = submittedQueries.liked.trim().toLowerCase();
      const filtered = likes.filter((item) => {
        if (!needle) return true;
        return `${item.title} ${item.clipTitle} ${item.channelName || ""}`.toLowerCase().includes(needle);
      });
      if (activeSort === "title") return [...filtered].sort((a, b) => a.title.localeCompare(b.title));
      if (activeSort === "newest") return [...filtered].sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
      return filtered;
    }

    const base = hubMode === "hub" ? hubReels : reels;
    const needle = submittedQueries.discover.trim().toLowerCase();
    const filtered = base.filter((item) => {
      if (hubMode === "hub" && hubId !== "all" && item.channelId !== hubId) return false;
      if (!needle || hubMode === "orion") return true;
      return `${item.title} ${item.clipTitle} ${item.channelName || ""}`.toLowerCase().includes(needle);
    });
    if (activeSort === "title") return [...filtered].sort((a, b) => a.title.localeCompare(b.title));
    if (activeSort === "newest") return [...filtered].sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
    return rankGlimpseReels(filtered, { prefs, profile, deadClips, sessionSeed });
  }, [activeSort, deadClips, hubId, hubMode, hubReels, likes, prefs, profile, reels, sessionSeed, submittedQueries, tab]);

  // Restore saved Remember My Place clip once when list arrives
  useEffect(() => {
    if (restoredPositionRef.current || !prefs.rememberPosition || !prefs.position?.reel?.videoKey) return;
    if (visibleList.length === 0) return;
    const match = visibleList.findIndex((item) => item.videoKey === prefs.position.reel.videoKey);
    if (match >= 0) setIndex(match);
    restoredPositionRef.current = true;
  }, [prefs.position, prefs.rememberPosition, visibleList]);

  const active = visibleList[index] || visibleList[0] || null;
  const activeLiked = Boolean(active && likes.some((item) => item.videoKey === active.videoKey));
  const embedUrl = useMemo(
    () => (active && !offline ? createGlimpseWrapperUrl(active.videoKey, { muted: prefs.startMuted || muted, privacyEnhanced: true }) : ""),
    // Deliberately keyed on video + attempt so Mute toggles live without reloading
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active?.videoKey, attempt, offline],
  );

  // Persist current tab + clip when Remember My Place is enabled
  useEffect(() => {
    if (!prefs.rememberPosition || !active) return;
    const next = { ...prefs, position: { tab, reel: active } };
    if (prefs.position?.tab === tab && prefs.position?.reel?.videoKey === active.videoKey) return;
    saveGlimpsePrefs(next);
    setPrefs(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.videoKey, prefs.rememberPosition, tab]);

  // Reset player status when clip changes
  useEffect(() => {
    setPlayerState(offline ? "error" : "loading");
    setPlayerError(offline ? "You're offline. Reconnect to stream this clip." : "");
  }, [active?.videoKey, attempt, offline]);

  // On-demand TMDB match for Scene Hub clips beyond the initial batch (e.g., All Scene Hubs #9..36 or anime movies)
  useEffect(() => {
    if (tab !== "discover" || hubMode !== "hub" || offline || !apiKey || !active) return;
    const targets = visibleList.slice(index, index + 3).filter(
      (item) => item && !item.tmdbId && !resolvedHubAttemptedRef.current.has(item.videoKey),
    );
    if (!targets.length) return;
    targets.forEach((item) => resolvedHubAttemptedRef.current.add(item.videoKey));
    let cancelled = false;
    Promise.all(targets.map((item) => resolveSceneEntryToTmdb(item, apiKey))).then((resolved) => {
      if (cancelled) return;
      const byKey = new Map(resolved.filter((item) => item?.tmdbId).map((item) => [item.videoKey, item]));
      if (!byKey.size) return;
      setHubReels((prev) => prev.map((item) => byKey.get(item.videoKey) || item));
    });
    return () => { cancelled = true; };
  }, [active, apiKey, hubMode, index, offline, tab, visibleList]);

  const goPrev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const goNext = useCallback(() => {
    setIndex((i) => {
      const next = Math.min(Math.max(0, visibleList.length - 1), i + 1);
      if (tab === "discover" && hubMode === "orion" && hasMore && !loadingMore && next >= visibleList.length - 3) {
        void loadOrionFeed(page + 1, true);
      }
      return next;
    });
  }, [hasMore, hubMode, loadOrionFeed, loadingMore, page, tab, visibleList.length]);

  const toggleLike = useCallback(() => {
    if (!active) return;
    setLikes((prev) => {
      const exists = prev.some((item) => item.videoKey === active.videoKey);
      const next = exists ? prev.filter((item) => item.videoKey !== active.videoKey) : [active, ...prev];
      saveGlimpseLikes(next);
      return next;
    });
  }, [active]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      webviewRef.current?.executeJavaScript?.(`window.orionGlimpseMute?.(${next ? "true" : "false"})`).catch?.(() => {});
      return next;
    });
  }, []);

  const skipUnavailable = useCallback(() => {
    if (!active) return;
    setDeadClips(markDeadClip(active.videoKey));
    setIndex((i) => Math.max(0, Math.min(i, visibleList.length - 2)));
  }, [active, visibleList.length]);

  const openDetails = useCallback(() => {
    if (!active?.tmdbId || !onNavigate) return;
    const item = active.rawItem || {
      id: active.tmdbId,
      media_type: active.mediaType,
      title: active.title,
      name: active.title,
      poster_path: active.posterPath || null,
      backdrop_path: active.backdropPath || null,
      genre_ids: active.genreIds || [],
    };
    onNavigate(active.mediaType === "tv" ? "tv" : "movie", item);
  }, [active, onNavigate]);

  const openYouTube = useCallback(() => {
    if (!active?.videoKey) return;
    window.electron?.openExternal?.(`https://www.youtube.com/watch?v=${active.videoKey}`);
  }, [active]);

  const handleSortChange = (value) => {
    const next = { ...prefs, sorts: { ...prefs.sorts, [tab]: value } };
    setPrefs(next);
    saveGlimpsePrefs(next);
    setIndex(0);
  };

  const handleHubChange = (value) => {
    if (value === "orion") {
      setHubMode("orion");
      setHubId("all");
    } else {
      setHubMode("hub");
      setHubId(value);
    }
    setIndex(0);
  };

  // Wire YouTube IFrame API events from the isolated persist:trailer webview
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview || !active || !embedUrl) return undefined;
    const onIpcMessage = (event) => {
      if (event?.channel !== "orion-trailer-event") return;
      const payload = event.args?.[0];
      if (!payload || payload.candidateId !== `glimpse:${active.videoKey}`) return;
      if (payload.type === "ready" || payload.type === "playing") {
        setPlayerState("playing");
        setPlayerError("");
      } else if (payload.type === "paused") {
        setPlayerState("paused");
      } else if (payload.type === "ended") {
        if (prefs.autoAdvance) goNext();
        else setPlayerState("paused");
      } else if (payload.type === "provider-error") {
        setPlayerState("error");
        setPlayerError(glimpseFailureMessage(payload.detail?.code));
      } else if (payload.type === "network-error" || payload.type === "timeout") {
        setPlayerState("error");
        setPlayerError("The clip could not load right now. Check your connection and retry.");
      }
    };
    const onFailLoad = (event) => {
      if (event?.errorCode === -3) return;
      setPlayerState("error");
      setPlayerError("The clip player could not connect. Retry or open it on YouTube.");
    };
    const onWillNavigate = (event) => {
      if (!event?.url || event.url === embedUrl) return;
      if (!event.url.startsWith("orion-trailer://player/")) {
        event.preventDefault?.();
      }
    };
    webview.addEventListener("ipc-message", onIpcMessage);
    webview.addEventListener("did-fail-load", onFailLoad);
    webview.addEventListener("will-navigate", onWillNavigate);
    return () => {
      webview.removeEventListener("ipc-message", onIpcMessage);
      webview.removeEventListener("did-fail-load", onFailLoad);
      webview.removeEventListener("will-navigate", onWillNavigate);
    };
  }, [active, embedUrl, goNext, prefs.autoAdvance]);

  useEffect(() => {
    const onKey = (event) => {
      if (showGuide) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (event.key === "ArrowDown" || event.key === "j" || event.key === "J") goNext();
      else if (event.key === "ArrowUp" || event.key === "k" || event.key === "K") goPrev();
      else if (event.key === "l" || event.key === "L") toggleLike();
      else if (event.key === "m" || event.key === "M") toggleMute();
      else if (event.key === "Enter" && active?.tmdbId) openDetails();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active?.tmdbId, goNext, goPrev, openDetails, showGuide, toggleLike, toggleMute]);

  const submitSearch = (event) => {
    event?.preventDefault?.();
    setSubmittedQueries((prev) => ({ ...prev, [tab]: activeQuery.trim() }));
    setIndex(0);
  };

  const clearSearch = () => {
    setQueries((prev) => ({ ...prev, [tab]: "" }));
    setSubmittedQueries((prev) => ({ ...prev, [tab]: "" }));
    setIndex(0);
  };

  const updateFilter = (key, value) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "region") next.subfilter = "all";
      if (key === "type") next.genre = null;
      return next;
    });
    setHubMode("orion");
    setIndex(0);
  };

  const clearFilters = () => {
    setFilters({ ...DEFAULT_FILTERS });
    setIndex(0);
  };

  const currentYear = new Date().getFullYear();

  return (
    <div className="fade-in glimpse-page">
      {prefs.ambientGlow && active?.artworkUrl && (
        <div
          className="glimpse-ambient-backdrop"
          style={{ backgroundImage: `url(${active.artworkUrl})` }}
          aria-hidden="true"
        />
      )}

      <div className="glimpse-header">
        <DesktopPageHeader
          eyebrow="Discover stories"
          title="Glimpse"
          subtitle="Explore movies, series, and anime through scenes and clips."
          actions={(
            <>
              <button
                type="button"
                className="orion-guide-trigger"
                aria-label="Glimpse Guide"
                title="Glimpse Guide"
                onClick={() => setShowGuide(true)}
              >
                ?
              </button>
              <button
                type="button"
                className="glimpse-icon-btn"
                aria-label="Glimpse settings"
                title="Glimpse settings"
                onClick={() => onNavigate?.("settings", { section: "glimpse" })}
              >
                <SettingsIcon size={16} />
              </button>
              <div className="type-toggle" role="tablist" aria-label="Glimpse sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "discover"}
                  className={`toggle-btn${tab === "discover" ? " active" : ""}`}
                  onClick={() => { setTab("discover"); setIndex(0); }}
                >
                  Discover
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "liked"}
                  className={`toggle-btn${tab === "liked" ? " active" : ""}`}
                  onClick={() => { setTab("liked"); setIndex(0); }}
                >
                  Liked ({likes.length})
                </button>
              </div>
            </>
          )}
        />
      </div>

      <div className="glimpse-toolbar">
        <div className="glimpse-select-wrap">
          <select value={activeSort} onChange={(e) => handleSortChange(e.target.value)} aria-label="Sort Glimpse">
            <option value="manual">{tab === "discover" ? "Manual (smart picks)" : "Saved order"}</option>
            <option value="newest">Newest</option>
            <option value="title">A–Z</option>
          </select>
        </div>

        {tab === "discover" && (
          <div className="glimpse-select-wrap">
            <select
              value={hubMode === "orion" ? "orion" : hubId}
              onChange={(e) => handleHubChange(e.target.value)}
              aria-label="Scene Hubs"
            >
              <option value="orion">Orion Feed (TMDB)</option>
              <option value="all">All Scene Hubs (9)</option>
              {GLIMPSE_SCENE_CHANNELS.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        {tab === "discover" && (
          <button
            type="button"
            className={`glimpse-filter-btn${filtersOpen || activeFilterCount > 0 ? " active" : ""}`}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            Filters
            {activeFilterCount > 0 && <span className="glimpse-filter-count">{activeFilterCount}</span>}
          </button>
        )}

        <form className="glimpse-search-wrap" onSubmit={submitSearch}>
          <span className="glimpse-search-icon"><SearchIcon size={14} /></span>
          <input
            className="glimpse-search-input"
            value={activeQuery}
            onChange={(e) => setQueries((prev) => ({ ...prev, [tab]: e.target.value }))}
            placeholder={tab === "liked" ? "Search Liked clips" : "Search titles in Glimpse"}
            aria-label={tab === "liked" ? "Search Liked clips" : "Search Glimpse titles"}
          />
          {(activeQuery || activeSubmittedQuery) && (
            <button type="button" className="glimpse-search-clear" onClick={clearSearch} aria-label="Clear search">
              ×
            </button>
          )}
        </form>
      </div>

      {tab === "discover" && filtersOpen && (
        <div className="glimpse-filter-panel">
          <label className="glimpse-filter-field">
            <span>Type</span>
            <div className="glimpse-select-wrap">
              <select value={filters.type} onChange={(e) => updateFilter("type", e.target.value)}>
                <option value="all">All</option>
                <option value="movie">Movies</option>
                <option value="tv">TV Shows</option>
                <option value="anime">Anime</option>
              </select>
            </div>
          </label>

          <label className="glimpse-filter-field">
            <span>Genre</span>
            <div className="glimpse-select-wrap">
              <select
                value={filters.genre?.id || ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  const found = genreOptions.find((g) => g.id === id) || null;
                  updateFilter("genre", found);
                }}
              >
                <option value="">All genres</option>
                {genreOptions.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          </label>

          <label className="glimpse-filter-field">
            <span>Region</span>
            <div className="glimpse-select-wrap">
              <select value={filters.region} onChange={(e) => updateFilter("region", e.target.value)}>
                {Object.entries(REGION_PRESETS).map(([id, preset]) => (
                  <option key={id} value={id}>{preset.name}</option>
                ))}
              </select>
            </div>
          </label>

          {filters.region !== "all" && SUBFILTER_PRESETS[filters.region] && (
            <label className="glimpse-filter-field">
              <span>Language / Area</span>
              <div className="glimpse-select-wrap">
                <select value={filters.subfilter} onChange={(e) => updateFilter("subfilter", e.target.value)}>
                  {SUBFILTER_PRESETS[filters.region].map((sf) => (
                    <option key={sf.id} value={sf.id}>{sf.name}</option>
                  ))}
                </select>
              </div>
            </label>
          )}

          <label className="glimpse-filter-field">
            <span>Year</span>
            <div className="glimpse-select-wrap">
              <select value={filters.year} onChange={(e) => updateFilter("year", e.target.value)}>
                <option value="">Any year</option>
                {Array.from({ length: 30 }, (_, i) => currentYear - i).map((y) => (
                  <option key={y} value={String(y)}>{y}</option>
                ))}
              </select>
            </div>
          </label>

          <label className="glimpse-filter-field">
            <span>Rating</span>
            <div className="glimpse-select-wrap">
              <select value={filters.rating} onChange={(e) => updateFilter("rating", e.target.value)}>
                <option value="0">Any rating</option>
                <option value="8">8.0+</option>
                <option value="7">7.0+</option>
                <option value="6">6.0+</option>
                <option value="5">5.0+</option>
              </select>
            </div>
          </label>

          {activeFilterCount > 0 && (
            <button type="button" className="btn btn-secondary" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {error && <div className="glimpse-status-note" role="status">{error}</div>}

      {loading && (
        <div className="glimpse-empty">
          <h3>Loading Glimpse…</h3>
          <p>{hubMode === "hub" ? "Fetching official YouTube Scene Hubs." : "Discovering movies, series, and anime clips."}</p>
        </div>
      )}

      {!loading && active && (
        <div className="glimpse-stage-layout">
          <div className="glimpse-stage-shell">
            {active.artworkUrl && (
              <div
                className="glimpse-stage-art"
                style={{ backgroundImage: `url(${active.artworkUrl})` }}
                aria-hidden="true"
              />
            )}

            {!offline && embedUrl && playerState !== "error" && (
              <webview
                key={`${active.videoKey}:${attempt}`}
                ref={webviewRef}
                src={embedUrl}
                partition="persist:trailer"
                preload={window.electron?.trailerWebviewPreloadPath || undefined}
                webpreferences="backgroundThrottling=no,contextIsolation=yes"
                className="glimpse-webview"
              />
            )}

            {playerState === "error" && (
              <div className="glimpse-stage-overlay" role="status">
                <WarningIcon size={30} color="var(--warning)" />
                <strong>Clip unavailable inside Orion</strong>
                <p>{playerError || "Try retrying, skipping to the next clip, or opening it on YouTube."}</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                  <button type="button" className="btn btn-primary" onClick={() => setAttempt((a) => a + 1)}>
                    Retry
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={openYouTube}>
                    Open on YouTube
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={skipUnavailable}>
                    Skip clip
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="glimpse-rail" aria-label="Active clip details">
            <div className="glimpse-rail-eyebrow">
              <span>{active.anime ? "ANIME" : active.mediaType === "tv" ? "SERIES" : "MOVIE"}</span>
              {active.year && <span>· {active.year}</span>}
              <span>· {String(active.kind || "clip").toUpperCase()}</span>
              {typeof active.rating === "number" && active.rating > 0 && (
                <span className="glimpse-rating-chip">★ {active.rating.toFixed(1)}</span>
              )}
            </div>

            {active.reason && <div className="glimpse-reason-chip">{active.reason}</div>}

            <h2 className="glimpse-rail-title">{active.title}</h2>
            <div className="glimpse-rail-clip">{active.clipTitle}</div>
            <div className="glimpse-rail-meta">{active.channelName || "Orion Glimpse"}</div>

            {active.overview && <p className="glimpse-rail-overview">{active.overview}</p>}

            {active.tmdbId && onNavigate ? (
              <button type="button" className="btn btn-primary glimpse-rail-primary" onClick={openDetails}>
                {active.mediaType === "tv" ? "Series details" : "Movie details"} →
              </button>
            ) : onNavigate && active.title ? (
              <button
                type="button"
                className="btn btn-secondary glimpse-rail-primary"
                onClick={() => onNavigate("search", active.title)}
              >
                Find in Orion →
              </button>
            ) : null}

            <div className="glimpse-rail-actions">
              <button
                type="button"
                className={activeLiked ? "btn btn-primary" : "btn btn-secondary"}
                onClick={toggleLike}
              >
                {activeLiked ? "Liked" : "Like"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={toggleMute}>
                {muted ? "Unmute" : "Mute"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={skipUnavailable} title="Skip and hide this clip">
                Skip
              </button>
            </div>

            <button type="button" className="btn btn-secondary" onClick={openYouTube} style={{ justifyContent: "center" }}>
              <ExternalLinkIcon size={14} /> Open on YouTube
            </button>

            <div className="glimpse-rail-nav">
              <button type="button" className="btn btn-secondary" disabled={index <= 0} onClick={goPrev}>
                Prev
              </button>
              <span className="glimpse-rail-counter">
                {index + 1} / {visibleList.length}{loadingMore ? "…" : ""}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={index >= visibleList.length - 1 && !hasMore}
                onClick={goNext}
              >
                Next
              </button>
            </div>

            <div className="glimpse-rail-keys">
              ↑/↓ or J/K to browse · L to Like · M to Mute{active.tmdbId ? " · Enter for Details" : ""}
            </div>
          </aside>
        </div>
      )}

      {!loading && !active && (
        <div className="glimpse-empty">
          <h3>{tab === "liked" ? "No Liked clips yet" : "No clips match right now"}</h3>
          <p>
            {tab === "liked"
              ? "Like clips while browsing Discover to keep them saved privately on this device."
              : "Try clearing filters, switching to Orion Feed, or retrying."}
          </p>
          {tab === "discover" && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                clearFilters();
                clearSearch();
                handleHubChange("orion");
              }}
            >
              Reset Glimpse feed
            </button>
          )}
        </div>
      )}

      {showGuide && <OrionGuideModal guideId="glimpse" onClose={() => setShowGuide(false)} />}
    </div>
  );
}
