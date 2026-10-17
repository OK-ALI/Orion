import {isAniEmbedHandoff} from '../features/anime/services/animeHandoff';
import {useAnimeHandoffPlayback} from '../features/anime/hooks/useAnimeHandoffPlayback';
import React, { useState, useEffect, useRef } from "react";
import { setupAmbientGlow } from "../shared/utils/playerAmbient";
import { getReadyWebContentsId } from "../features/player/services/webviewLifecycle";
import {
  getMiniPlayerBounds,
  getMiniPlayerStorageKey,
  MINI_PLAYER_DEFAULT_WIDTH,
} from "../shared/utils/miniPlayerGeometry";
import { handleNativePlayerKey } from "../features/player/services/nativeKeyboard";
import { controlHtmlMedia, readHtmlMedia } from "../features/player/services/remoteHtmlMedia";
import { controlRemotePlayback } from "../features/player/services/remotePlaybackSession";
import { registerRemotePointerSurface } from "../features/player/services/remotePointerSurfaces";

export default function MiniPlayer({ url, title, context, initialState, subtitles = [], onClose, onExpand, onPopOut, onProgress, onReady, remoteOwnerId, active = true }) {
  const isLocal = String(url || "").startsWith("orion-media://");
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState({
    width: MINI_PLAYER_DEFAULT_WIDTH,
    height: Math.round(MINI_PLAYER_DEFAULT_WIDTH * (9 / 16)),
  });
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);

  const playerRef = useRef(null);
  const webviewRef = useRef(null);
  const nativeVideoRef = useRef(null);
  const dragStart = useRef({ x: 0, y: 0 });
  const playerStart = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const webContentsIdRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(Number(initialState?.currentTime) || 0);
  const [duration, setDuration] = useState(Number(initialState?.duration) || 0);
  const [volume, setVolume] = useState(Number(initialState?.volume ?? 1));
  const restoredRef = useRef(false);
  const ambientCleanupRef = useRef(null);
  const [ambientImage, setAmbientImage] = useState("");
  const [ambientColors, setAmbientColors] = useState(["var(--accent)", "var(--spectral)"]);
  const lastProgressSavedRef = useRef(0);
  const readyTimeoutRef = useRef(null);
  const readyReportedRef = useRef(false);
  const chromeTimerRef = useRef(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const restoreTimersRef = useRef([]);
  const attachmentRef = useRef(null);
  const animeHandoffCancelRef = useRef(0);

  useEffect(() => {
    if (!active) return undefined;
    return registerRemotePointerSurface({
      id: `mini-player:${remoteOwnerId || "active"}`,
      kind: isLocal ? "renderer" : "webview",
      priority: 300,
      getElement: () => isLocal ? nativeVideoRef.current : webviewRef.current,
      getWebContentsId: () => isLocal ? null : getReadyWebContentsId(webviewRef.current),
    });
  }, [active, isLocal, remoteOwnerId, url]);

  const clearRestoreTimers = () => {
    animeHandoffCancelRef.current++;
    restoreTimersRef.current.forEach(window.clearTimeout);
    restoreTimersRef.current = [];
  };

  const revealChrome = () => {
    setChromeVisible(true);
    window.clearTimeout(chromeTimerRef.current);
    if (!isDragging && !isResizing) {
      chromeTimerRef.current = window.setTimeout(() => {
        const focused = playerRef.current?.contains(document.activeElement);
        if (!focused) setChromeVisible(false);
      }, 2500);
    }
  };

  useEffect(() => {
    revealChrome();
    return () => window.clearTimeout(chromeTimerRef.current);
  }, [isDragging, isResizing]);
  const reportReady = () => {
    if (readyReportedRef.current) return;
    readyReportedRef.current = true;
    const video = nativeVideoRef.current;
    const targetId = webContentsIdRef.current;
    const remoteAttachmentId = crypto.randomUUID();
    attachmentRef.current = remoteAttachmentId;
    const valid = () => attachmentRef.current === remoteAttachmentId && (isLocal
      ? video && video === nativeVideoRef.current && video.isConnected
      : targetId && targetId === webContentsIdRef.current);
    onReadyRef.current?.({
      remoteOwnerId, remoteAttachmentId, webContentsId: targetId, local: isLocal, attached: true,
      readPlaybackState: (options) => valid() ? (isLocal ? readHtmlMedia(video) : window.electron?.queryVideoProgress?.(targetId, options)) : null,
      controlPlayback: async (command, operation) => {
        if (!valid()) return { ok: false, error: "The mini-player target changed." };
        // A restored handoff must not overwrite a subsequent user command.
        clearRestoreTimers();
        return isLocal ? controlHtmlMedia(video, command, operation) : controlRemotePlayback({ webContentsId: targetId }, command, window.electron, operation);
      },
    });
  };

  useEffect(() => {
    const handler = (event) => {
      const command = event.detail;
      if (command === "stop") { onClose?.(); return; }
      if (isLocal && nativeVideoRef.current) {
        const video = nativeVideoRef.current;
        if (command === "play") video.play().catch(() => {});
        if (command === "pause") video.pause();
        if (command === "toggle") video.paused ? video.play().catch(() => {}) : video.pause();
        if (command === "restart") { video.currentTime = 0; video.play().catch(() => {}); }
        if (command === "seekBackward") video.currentTime = Math.max(0, video.currentTime - 10);
        if (command === "seekForward") video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
        if (command === "toggleMute") video.muted = !video.muted;
        if (command === "volumeUp") { video.muted = false; video.volume = Math.min(1, video.volume + 0.05); }
        if (command === "volumeDown") video.volume = Math.max(0, video.volume - 0.05);
        if (String(command).startsWith("seek:")) {
          const seconds = Number(String(command).slice(5));
          if (Number.isFinite(seconds)) video.currentTime = Math.max(0, seconds);
        }
        if (String(command).startsWith("speed:")) {
          const rate = Number(String(command).slice(6));
          if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) video.playbackRate = rate;
        }
      }
    };
    window.addEventListener("orion:media-command", handler);
    return () => window.removeEventListener("orion:media-command", handler);
  }, [isLocal, onClose]);

  useEffect(() => {
    if (!isLocal || !active) return undefined;
    const handler = (event) => handleNativePlayerKey(event, nativeVideoRef.current, {
      onMini: () => {},
    });
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, isLocal]);

  // Inject CSS to scale down subtitles for the mini-player
  useEffect(() => {
    if (isLocal || !active) return undefined;
    const wv = webviewRef.current;
    if (!wv) return;
    let disposed = false;
    clearRestoreTimers();
    readyReportedRef.current = false;
    restoredRef.current = false;
    webContentsIdRef.current = null;
    const injectStyles = () => {
      if (disposed) return;
      webContentsIdRef.current = getReadyWebContentsId(wv);
      // Target attachment is separate from actual media readiness.
      readyReportedRef.current = false;
      reportReady();
      setLoading(false);
      setLoadError("");
      const css = `
        video::cue {
          font-size: 13px !important;
          background: rgba(0, 0, 0, 0.75) !important;
        }
        .jw-captions, .jw-caption-text,
        .vjs-text-track-display, .vjs-text-track-cue,
        .plyr__captions, .plyr__caption,
        .art-subtitles, .art-subtitle,
        .shaka-text-container, .shaka-text-region,
        .dplayer-subtitles, .dplayer-subtitle,
        [class*="caption"], [class*="subtitle"], [class*="cue"] {
          font-size: 11px !important;
          line-height: 1.3 !important;
          padding: 2px 4px !important;
          bottom: 12px !important;
          transform: translateY(0) !important;
          margin-bottom: 0 !important;
        }
      `;
      wv.insertCSS(css).catch(() => {});
      ambientCleanupRef.current?.();
      ambientCleanupRef.current = setupAmbientGlow(wv, (image, colors) => {
        setAmbientImage(image);
        if (Array.isArray(colors)) setAmbientColors(colors);
      }, { captureElement: playerRef.current });
      if (!isAniEmbedHandoff(url, initialState) && !restoredRef.current && window.electron?.setVideoState) {
        restoredRef.current = true;
        const targetId = webContentsIdRef.current;
        const restore = () => !disposed && window.electron.setVideoState(targetId, {
          currentTime: Number(initialState?.currentTime) || 0,
          paused: Boolean(initialState?.paused),
          muted: Boolean(initialState?.muted),
          volume: Number(initialState?.volume ?? 1),
        }).catch(() => {});
        restoreTimersRef.current.push(window.setTimeout(restore, 350));
        restoreTimersRef.current.push(window.setTimeout(restore, 1400));
      }
      window.clearTimeout(readyTimeoutRef.current);
      readyTimeoutRef.current = window.setTimeout(() => { setLoading(false); reportReady(); }, 2500);
    };
    const handleStart = () => {
      if (!webContentsIdRef.current) setLoading(true);
    };
    const handleStop = () => setLoading(false);
    const handleFailure = (event) => {
      if (event?.errorCode === -3) return;
      setLoading(false);
      setLoadError(event?.errorDescription || "The mini-player could not load this source.");
    };
    wv.addEventListener("dom-ready", injectStyles);
    wv.addEventListener("did-start-loading", handleStart);
    wv.addEventListener("did-stop-loading", handleStop);
    wv.addEventListener("did-fail-load", handleFailure);
    return () => {
      disposed = true;
      clearRestoreTimers();
      webContentsIdRef.current = null;
      readyReportedRef.current = false;
      attachmentRef.current = null;
      onReadyRef.current?.({ remoteOwnerId, webContentsId: null, local: false });
      wv.removeEventListener("dom-ready", injectStyles);
      wv.removeEventListener("did-start-loading", handleStart);
      wv.removeEventListener("did-stop-loading", handleStop);
      wv.removeEventListener("did-fail-load", handleFailure);
      ambientCleanupRef.current?.();
      window.clearTimeout(readyTimeoutRef.current);
    };
  }, [active, isLocal, url, remoteOwnerId]);

  useEffect(() => {
    if (!isLocal || !active) return;
    const video = nativeVideoRef.current;
    if (!video) return;
    readyReportedRef.current = false;
    const restore = () => {
      video.currentTime = Math.max(0, Number(initialState?.currentTime) || 0);
      video.volume = Math.max(0, Math.min(1, Number(initialState?.volume ?? 1)));
      video.muted = Boolean(initialState?.muted);
      if (!initialState?.paused) video.play().catch(() => {});
      setLoading(false);
      setLoadError("");
    };
    const ready = () => { setLoading(false); setLoadError(""); reportReady(); };
    const failed = () => { setLoading(false); setLoadError("The downloaded file could not be played."); };
    video.addEventListener("loadedmetadata", restore, { once: true });
    video.addEventListener("canplay", ready);
    video.addEventListener("error", failed);
    if (video.readyState >= 2) ready();
    return () => {
      readyReportedRef.current = false;
      attachmentRef.current = null;
      onReadyRef.current?.({ remoteOwnerId, webContentsId: null, local: true });
      video.removeEventListener("loadedmetadata", restore);
      video.removeEventListener("canplay", ready);
      video.removeEventListener("error", failed);
    };
  }, [active, isLocal, url, remoteOwnerId]);

  useEffect(() => {
    let disposed = false;
    const updatePlaybackState = async () => {
      if (!active) return;
      if (isLocal) {
        const video = nativeVideoRef.current;
        if (!video) return;
        setPaused(video.paused); setMuted(video.muted); setCurrentTime(video.currentTime || 0);
        setDuration(video.duration || 0); setVolume(video.volume);
        return;
      }
      const id = webContentsIdRef.current;
      if (!id || !window.electron?.queryVideoProgress) return;
      const state = await window.electron.queryVideoProgress(id).catch(() => null);
      if (disposed || id !== webContentsIdRef.current || !state) return;
      setLoading(false);
      setLoadError("");
      reportReady();
      setPaused(Boolean(state.paused));
      setMuted(Boolean(state.muted));
      setCurrentTime(Number(state.currentTime) || 0);
      setDuration(Number(state.duration) || 0);
      setVolume(Number(state.volume ?? 1));
      if (state.duration > 0 && Date.now() - lastProgressSavedRef.current > 4500) {
        lastProgressSavedRef.current = Date.now();
        onProgress?.(state);
      }
    };
    const timer = window.setInterval(updatePlaybackState, 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [active, url, isLocal, onProgress]);

  useAnimeHandoffPlayback({url,active,webviewRef,initialState,ownerId:remoteOwnerId,cancelRef:animeHandoffCancelRef});

  const snapshot = async () => {
    if (isLocal && nativeVideoRef.current) {
      const video = nativeVideoRef.current;
      return { currentTime: video.currentTime || 0, duration: video.duration || 0, paused: video.paused, muted: video.muted, volume: video.volume };
    }
    const id = webContentsIdRef.current;
    const state = id && window.electron?.queryVideoProgress
      ? await window.electron.queryVideoProgress(id).catch(() => null)
      : null;
    return state || { currentTime, duration, paused, muted, volume };
  };

  const applyState = async (next) => {
    if (isLocal && nativeVideoRef.current) {
      const video = nativeVideoRef.current;
      if (Number.isFinite(Number(next.currentTime))) video.currentTime = Math.max(0, Number(next.currentTime));
      if (Number.isFinite(Number(next.volume))) video.volume = Math.max(0, Math.min(1, Number(next.volume)));
      if (typeof next.muted === "boolean") video.muted = next.muted;
      if (next.paused === true) video.pause();
      if (next.paused === false) video.play().catch(() => {});
      setCurrentTime(video.currentTime || 0); setDuration(video.duration || 0); setPaused(video.paused); setMuted(video.muted); setVolume(video.volume);
      return;
    }
    const id = webContentsIdRef.current;
    if (!id || !window.electron?.setVideoState) return;
    const result = await window.electron.setVideoState(id, next);
    if (result?.ok) {
      setCurrentTime(Number(result.currentTime) || 0);
      setDuration(Number(result.duration) || duration);
      setPaused(Boolean(result.paused));
      setMuted(Boolean(result.muted));
      setVolume(Number(result.volume ?? volume));
    }
  };

  useEffect(() => {
    if (!active || !readyReportedRef.current) return;
    applyState({
      paused: Boolean(initialState?.paused),
      muted: Boolean(initialState?.muted),
      volume: Number(initialState?.volume ?? 1),
    });
  }, [active]);

  const handlePopOut = async () => {
    const state = await snapshot();
    await applyState({ ...state, paused: true });
    const result = await onPopOut?.({ ...state, paused: false });
    if (result && !result.ok) {
      setLoadError(result.error || "The pop-out player could not be opened.");
      await applyState({ ...state, paused: false });
    }
  };

  const handleExpand = async () => {
    const state = await snapshot();
    await applyState({ ...state, paused: true });
    onExpand?.({ ...state, paused: false });
  };

  // Load saved position and size on mount
  useEffect(() => {
    const bounds = getMiniPlayerBounds(window);
    setSize({ width: bounds.width, height: bounds.height });
    setPosition({ x: bounds.x, y: bounds.y });
  }, []);

  // Update bounds when window resizes
  useEffect(() => {
    const handleWindowResize = () => {
      setPosition((prev) => {
        const maxX = window.innerWidth - size.width - 10;
        const maxY = window.innerHeight - size.height - 10;
        return {
          x: Math.max(10, Math.min(maxX, prev.x)),
          y: Math.max(10, Math.min(maxY, prev.y)),
        };
      });
    };

    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, [size]);

  // Dragging logic
  const handleDragStart = (e) => {
    if (e.target.closest(".orion-mini-player-btn")) return; // Don't drag if clicking buttons
    setIsDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY };
    playerStart.current = { x: position.x, y: position.y };
    e.preventDefault();
  };

  // Resizing logic
  const handleResizeStart = (e) => {
    setIsResizing(true);
    dragStart.current = { x: e.clientX, y: e.clientY };
    playerStart.current = { w: size.width, h: size.height, x: position.x, y: position.y };
    e.preventDefault();
    e.stopPropagation();
  };

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (isDragging) {
        const dx = e.clientX - dragStart.current.x;
        const dy = e.clientY - dragStart.current.y;
        
        let newX = playerStart.current.x + dx;
        let newY = playerStart.current.y + dy;

        // Visual constraints during drag (keep some part of the player visible)
        newX = Math.max(0, Math.min(window.innerWidth - size.width, newX));
        newY = Math.max(0, Math.min(window.innerHeight - size.height, newY));

        setPosition({ x: newX, y: newY });
      } else if (isResizing) {
        const dx = e.clientX - dragStart.current.x;
        
        // Calculate new width
        let newWidth = playerStart.current.w + dx;
        newWidth = Math.max(320, Math.min(640, newWidth)); // keep embedded controls usable

        // Constrain so it doesn't expand offscreen to the right/bottom
        if (playerStart.current.x + newWidth > window.innerWidth - 10) {
          newWidth = window.innerWidth - 10 - playerStart.current.x;
        }

        setSize({
          width: newWidth,
          height: Math.round(newWidth * (9 / 16)),
        });
      }
    };

    const handleMouseUp = () => {
      if (isDragging) {
        setIsDragging(false);
        
        // Snap to corners (within 30px edge check)
        let finalX = position.x;
        let finalY = position.y;
        const snapMargin = 30;
        const borderMargin = 20;

        if (finalX < snapMargin) {
          finalX = borderMargin;
        } else if (window.innerWidth - (finalX + size.width) < snapMargin) {
          finalX = window.innerWidth - size.width - borderMargin;
        }

        if (finalY < snapMargin) {
          finalY = borderMargin;
        } else if (window.innerHeight - (finalY + size.height) < snapMargin) {
          finalY = window.innerHeight - size.height - borderMargin;
        }

        setPosition({ x: finalX, y: finalY });
        
        // Persist settings
        localStorage.setItem(
          getMiniPlayerStorageKey(),
          JSON.stringify({ x: finalX, y: finalY, width: size.width })
        );
      }

      if (isResizing) {
        setIsResizing(false);
        localStorage.setItem(
          getMiniPlayerStorageKey(),
          JSON.stringify({ x: position.x, y: position.y, width: size.width })
        );
      }
    };

    if (isDragging || isResizing) {
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    }

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging, isResizing, position, size]);

  return (
      <div
        ref={playerRef}
        className={`orion-mini-player${isDragging ? " is-dragging" : ""}${isResizing ? " is-resizing" : ""}${chromeVisible ? " chrome-visible" : ""}${active ? " is-active" : " is-handoff-pending"}`}
        onMouseMove={revealChrome}
        onTouchStart={revealChrome}
        onFocusCapture={revealChrome}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) revealChrome();
        }}
        style={{
          left: `${position.x}px`,
          top: `${position.y}px`,
          width: `${size.width}px`,
          height: `${size.height}px`,
          position: "fixed",
          zIndex: 9999,
          "--mini-ambient": ambientImage ? `url(${ambientImage})` : "none",
          "--mini-ambient-a": ambientColors[0],
          "--mini-ambient-b": ambientColors[1],
        }}
      >
        <div className="orion-mini-player-frame">
        {/* Auto-hiding drag handle and player actions */}
        <div className="orion-mini-player-drag-handle" onMouseDown={handleDragStart}>
          <div className="orion-mini-player-title" title={title}>
            <span>{title || "Now Playing"}</span>
            {context && <small>{context}</small>}
          </div>
          <div className="orion-mini-player-actions">
            {onPopOut && (
              <button
                className="orion-mini-player-btn"
                onClick={handlePopOut}
                title="Open always-on-top pop-out"
                aria-label="Open always-on-top pop-out"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M14 3h7v7" /><path d="M10 14 21 3" /><path d="M21 14v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h6" /></svg>
              </button>
            )}
            {/* Expand Button */}
            <button
              className="orion-mini-player-btn expand"
              onClick={handleExpand}
              title="Expand to Full Player"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 3h6v6" />
                <path d="M9 21H3v-6" />
                <path d="M21 3l-7 7" />
                <path d="M3 21l7-7" />
              </svg>
            </button>
            {/* Close Button */}
            <button
              className="orion-mini-player-btn close"
              onClick={onClose}
              title="Close Player"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Webview Content */}
        <div className="orion-mini-player-content">
          {!active ? (
            <div className="orion-mini-player-webview" aria-label="Transferring playback to mini-player" />
          ) : isLocal ? (
            <video ref={nativeVideoRef} className="orion-mini-player-webview" src={url} playsInline controls>
              {subtitles.map((subtitle, index) => <track key={subtitle.url} kind="subtitles" src={subtitle.url} srcLang={subtitle.lang || "en"} label={subtitle.lang || `Subtitle ${index + 1}`} default={index === 0} />)}
            </video>
          ) : (
            <webview
              ref={webviewRef}
              className="orion-mini-player-webview"
              src={url}
              partition="persist:player"
              allowpopups="false"
              webpreferences="backgroundThrottling=no,contextIsolation=yes"
              style={{ width: "100%", height: "100%", border: "none", position: "relative", zIndex: 2 }}
            />
          )}
          {(loading || loadError) && (
            <div className="orion-mini-player-status" role={loadError ? "alert" : "status"}>
              <div>{loadError || "Preparing mini-player…"}</div>
              {loadError && (
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setLoadError("");
                    setLoading(true);
                    webviewRef.current?.reload?.();
                  }}
                >
                  Retry
                </button>
              )}
            </div>
          )}
          {/* Theme-aware resize target in the bottom-right corner */}
          <div
            className="orion-mini-player-resize-handle"
            onMouseDown={handleResizeStart}
          />
        </div>
        </div>
      </div>
  );
}
