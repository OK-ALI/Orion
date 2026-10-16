// Sandboxed preload for player webview (cross-origin guest pages).
// No Electron API is exposed to guest scripts. The only bridge is a narrow,
// sanitized PLAYER_EVENT relay to Orion's host renderer.

const { ipcRenderer } = require("electron");

const finiteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const sanitizePlayerEvent = (value) => {
  if (typeof value === "string" && value.length <= 4_096) {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== "object") return null;
  const isCineSrcEvent = typeof value.type === "string" && value.type.startsWith("cinesrc:");
  const payload = value.type === "PLAYER_EVENT"
    ? (value.data && typeof value.data === "object" ? value.data : value)
    : isCineSrcEvent ? value : null;
  if (!payload) return null;

  const providerStatus = String(payload.player_status || "").toLowerCase();
  const event = String(payload.event || payload.action || payload.type || providerStatus || "")
    .replace(/^cinesrc:/, "")
    .slice(0, 48);
  const currentTime = finiteNumber(payload.currentTime ?? payload.time ?? payload.position ?? payload.player_progress);
  const duration = finiteNumber(payload.duration ?? payload.totalTime ?? payload.length ?? payload.player_duration);
  const volume = finiteNumber(payload.volume);
  const paused = typeof payload.paused === "boolean"
    ? payload.paused
    : event === "pause" || providerStatus.includes("pause")
      ? true
      : event === "play" || event === "playing" || event === "timeupdate" || providerStatus.includes("play")
        ? false
        : null;

  if (!event && currentTime == null && duration == null) return null;
  return {
    event,
    currentTime,
    duration,
    paused,
    volume,
    buffering: Boolean(payload.buffering || event === "waiting" || event === "buffering"),
    capturedAt: Date.now(),
  };
};

const PLAYER_EVENT_ORIGINS = new Set([
  "https://player.videasy.net",
  "https://player.videasy.to",
  "https://vidlink.pro",
  "https://vidnest.fun",
  "https://vidsrc.cc",
  "https://vidsrc.ir",
  "https://cinesrc.st",
  "https://vixsrc.to",
  "https://vsembed.su",
]);

globalThis.addEventListener("message", (event) => {
  try {
    if (!PLAYER_EVENT_ORIGINS.has(event?.origin)) return;
    const payload = sanitizePlayerEvent(event?.data);
    if (payload) ipcRenderer.sendToHost("orion-player-event", payload);
  } catch {}
});


// AniLink's public event contract is accepted only from this wrapper's exact frame.
function sanitizeAniLinkEvent(event) {
  if (globalThis.location?.protocol !== 'orion-media:' || globalThis.location?.hostname !== 'player'
    || globalThis.location?.pathname !== '/anilink' || event.origin !== 'https://anilink.cc') return null;
  const frame = document.getElementById('orion-anime-frame');
  if (!frame?.isConnected || event.source !== frame.contentWindow || document.querySelectorAll('#orion-anime-frame').length !== 1) return null;
  let target, expected;
  try { expected = new URL(globalThis.location.href).searchParams.get('src'); target = new URL(frame.src);
    if (target.href !== expected || target.origin !== event.origin) return null;
  } catch { return null; }
  const identity = /^\/watch\/([1-9]\d*)\/([1-9]\d*)$/.exec(target.pathname);
  const data = event.data, payload = data?.payload;
  if (!identity || !data || typeof data !== 'object' || Array.isArray(data) || !payload || typeof payload !== 'object'
    || Array.isArray(payload) || Object.keys(payload).length > 32 || !/^anilink-player:(play|pause|progress|ended|error)$/.test(data.type)) return null;
  if (data.type === 'anilink-player:error') {
    if (payload.anilistId !== undefined && (!Number.isSafeInteger(payload.anilistId) || String(payload.anilistId) !== identity[1])
      || payload.episodeNumber !== undefined && (!Number.isSafeInteger(payload.episodeNumber) || String(payload.episodeNumber) !== identity[2])
      || payload.variant !== undefined && payload.variant !== target.searchParams.get('variant')) return null;
    // Provider text is untrusted and may contain URLs or private data. Relay a fixed code only.
    return { event: 'error', errorCode: 'provider-unavailable', ownerUrl: globalThis.location.href, capturedAt: Date.now() };
  }
  if (!Number.isSafeInteger(payload.anilistId) || String(payload.anilistId) !== identity[1]
    || !Number.isSafeInteger(payload.episodeNumber) || String(payload.episodeNumber) !== identity[2]
    || payload.variant !== target.searchParams.get('variant') || !Number.isFinite(payload.position) || payload.position < 0
    || !Number.isFinite(payload.duration) || payload.duration <= 0 || payload.position > payload.duration) return null;
  return { event: data.type.slice(15), currentTime: payload.position, duration: payload.duration,
    paused: data.type.endsWith(':pause') || data.type.endsWith(':ended'), buffering: false, ownerUrl: globalThis.location.href, capturedAt: Date.now() };
}
globalThis.addEventListener('message', event => {
  try { const value = sanitizeAniLinkEvent(event); if (value) ipcRenderer.sendToHost('orion-player-event', value); } catch {}
});

const removeConservativeAdNodes = (root = document) => {
  const selectors = [
    // iframe-based ads
    "iframe[src*='doubleclick.net']",
    "iframe[src*='googlesyndication.com']",
    "iframe[src*='profitableratecpm.com']",
    "iframe[src*='adexchangeclear.com']",
    "iframe[src*='asokapygmoid.com']",
    "ins.adsbygoogle",
    "[id^='google_ads_']",
    // VidSrc / VsEmbed div-based click-hijack overlays
    "div[style*='z-index'][style*='position: fixed'][style*='pointer-events']",
    "div[style*='z-index: 2147483647']",
    "div[class*='overlay'][style*='position: absolute'][style*='cursor: pointer']",
    // Transparent full-page anchor overlays used for ad redirects
    "a[target='_blank'][style*='position: fixed'][style*='z-index']",
    "a[target='_blank'][style*='position: absolute'][style*='inset']",
    // Common ad container class patterns
    "[class*='ad-overlay']",
    "[class*='popunder']",
    "[class*='adblock-detector']",
    "[id*='popover-ad']",
  ];
  for (const node of root.querySelectorAll?.(selectors.join(",")) || []) node.remove();
};

globalThis.addEventListener("DOMContentLoaded", () => {
  removeConservativeAdNodes();
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes || []) {
        if (node?.nodeType === 1) removeConservativeAdNodes(node);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Provider controls are not ordinary external anchors. Suppress click-through
  // overlays that try to leave the embedded player; Electron also denies the
  // resulting popup at the webContents boundary.
  document.addEventListener("click", (event) => {
    const anchor = event.target?.closest?.("a[href]");
    if (!anchor) return;
    try {
      const target = new URL(anchor.href, window.location.href);
      const leavesPlayer = target.protocol.startsWith("http") && target.origin !== window.location.origin;
      if (leavesPlayer || anchor.target === "_blank") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } catch {}
  }, true);
}, { once: true });
