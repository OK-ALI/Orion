const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronPopout", {
  minimize: () => ipcRenderer.invoke("popout-window-minimize"),
  close: () => ipcRenderer.invoke("popout-window-close"),
  toggleMaximize: () => ipcRenderer.invoke("popout-window-toggle-maximize"),
  isMaximized: () => ipcRenderer.invoke("popout-window-is-maximized"),
  playbackState: () => ipcRenderer.invoke("popout-playback-state"),
  controlPlayback: (action, value) => ipcRenderer.invoke("popout-control", action, value),
});

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const BAR_H = 44;
const REMOTE_CURSOR_INACTIVITY_MS = 4_000;
const REMOTE_CURSOR_MAX_SIGNAL_AGE_MS = 250;
const REMOTE_CURSOR_SETTLE_PX = 0.35;
const REMOTE_CURSOR_CHANNEL = "popout-remote-pointer";

let remoteCursorTarget = null;
let remoteCursorPosition = null;
let remoteCursorFrameAt = 0;
let remoteCursorRaf = null;
let remoteCursorInactivityTimer = null;
let remoteCursorPressedTimer = null;

function css(el, styles) {
  Object.assign(el.style, styles);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function injectRemoteCursorStyle() {
  if (document.getElementById("__orion_remote_cursor_style__")) return;
  const style = document.createElement("style");
  style.id = "__orion_remote_cursor_style__";
  style.textContent = `
    #__orion_remote_cursor__ {
      position: fixed;
      top: 0;
      left: 0;
      width: 1px;
      height: 1px;
      pointer-events: none !important;
      z-index: 2147483647;
      will-change: transform;
      contain: layout style;
      opacity: 0;
      transition: opacity 90ms linear;
    }
    #__orion_remote_cursor__::before {
      content: "";
      position: absolute;
      width: 26px;
      height: 26px;
      left: -13px;
      top: -13px;
      border: 1.5px solid rgba(255, 255, 255, 0.28);
      border-radius: 50%;
      background: radial-gradient(circle, rgba(229, 9, 20, 0.46) 0%, rgba(229, 9, 20, 0.16) 54%, transparent 78%);
      box-shadow: 0 0 14px rgba(229, 9, 20, 0.30);
      opacity: 0.78;
      transform: scale(0.88);
      transition: opacity 105ms ease, transform 105ms ease, border-color 105ms ease;
    }
    #__orion_remote_cursor__ > span {
      position: absolute;
      width: 7px;
      height: 7px;
      left: -3.5px;
      top: -3.5px;
      border-radius: 50%;
      background: #ffffff;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 0 10px rgba(255, 86, 94, 0.85);
      transform-origin: center;
      transition: transform 90ms ease, box-shadow 90ms ease;
    }
    #__orion_remote_cursor__.is-pressed::before {
      opacity: 1;
      transform: scale(0.68);
      border-color: #ffffff;
    }
    #__orion_remote_cursor__.is-pressed > span {
      transform: scale(1.34);
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 0 14px rgba(255, 86, 94, 0.95);
    }
    @media (prefers-reduced-motion: reduce) {
      #__orion_remote_cursor__,
      #__orion_remote_cursor__::before,
      #__orion_remote_cursor__ > span { transition: none; }
    }
  `;
  (document.head || document.documentElement)?.appendChild(style);
}

function getOrCreateRemoteCursor() {
  injectRemoteCursorStyle();
  let cursor = document.getElementById("__orion_remote_cursor__");
  if (!cursor && document.body) {
    cursor = document.createElement("div");
    cursor.id = "__orion_remote_cursor__";
    const glyph = document.createElement("span");
    cursor.appendChild(glyph);
    document.body.appendChild(cursor);
  }
  return cursor;
}

function prefersReducedRemoteCursorMotion() {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return false;
  }
}

function normalizeRemoteCursorPoint(payload = {}) {
  const maxX = Math.max(0, (Number(window.innerWidth) || 1) - 1);
  const maxY = Math.max(0, (Number(window.innerHeight) || 1) - 1);
  const rawX = Number(payload.x);
  const rawY = Number(payload.y);
  return {
    x: clamp(Number.isFinite(rawX) ? rawX : 0, 0, maxX),
    y: clamp(Number.isFinite(rawY) ? rawY : 0, 0, maxY),
    receivedAt: performance.now(),
  };
}

function stepRemoteCursorVisual(current, target, deltaMs) {
  if (!target) return { position: current || null, settled: true };
  if (!current || prefersReducedRemoteCursorMotion()) {
    return { position: { x: target.x, y: target.y }, settled: true };
  }

  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= REMOTE_CURSOR_SETTLE_PX) {
    return { position: { x: target.x, y: target.y }, settled: true };
  }

  const boundedDelta = Math.max(1, Math.min(34, Number(deltaMs) || 16.67));
  const tauMs = distance >= 180 ? 4 : distance >= 72 ? 5 : 6;
  const alpha = 1 - Math.exp(-boundedDelta / tauMs);
  const x = current.x + dx * alpha;
  const y = current.y + dy * alpha;
  const remaining = Math.hypot(target.x - x, target.y - y);
  if (remaining <= REMOTE_CURSOR_SETTLE_PX) {
    return { position: { x: target.x, y: target.y }, settled: true };
  }
  return { position: { x, y }, settled: false };
}

function applyRemoteCursorVisual(position) {
  const cursor = getOrCreateRemoteCursor();
  if (!cursor || !position) return;
  cursor.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`;
  cursor.style.opacity = "1";
}

function clearRemoteCursorVisual() {
  remoteCursorTarget = null;
  remoteCursorPosition = null;
  remoteCursorFrameAt = 0;

  if (remoteCursorRaf) {
    cancelAnimationFrame(remoteCursorRaf);
    remoteCursorRaf = null;
  }
  if (remoteCursorInactivityTimer) {
    clearTimeout(remoteCursorInactivityTimer);
    remoteCursorInactivityTimer = null;
  }
  if (remoteCursorPressedTimer) {
    clearTimeout(remoteCursorPressedTimer);
    remoteCursorPressedTimer = null;
  }

  const cursor = document.getElementById("__orion_remote_cursor__");
  if (cursor) {
    cursor.style.opacity = "0";
    cursor.classList.remove("is-pressed");
  }
}

function scheduleRemoteCursorInactivityCleanup() {
  if (remoteCursorInactivityTimer) clearTimeout(remoteCursorInactivityTimer);
  remoteCursorInactivityTimer = setTimeout(() => {
    remoteCursorInactivityTimer = null;
    clearRemoteCursorVisual();
  }, REMOTE_CURSOR_INACTIVITY_MS);
}

function renderRemoteCursorFrame(timestamp) {
  remoteCursorRaf = null;
  if (!remoteCursorTarget) return;

  const frameAt = Number.isFinite(Number(timestamp)) ? Number(timestamp) : performance.now();
  const deltaMs = remoteCursorFrameAt > 0 ? frameAt - remoteCursorFrameAt : 16.67;
  remoteCursorFrameAt = frameAt;

  const result = stepRemoteCursorVisual(remoteCursorPosition, remoteCursorTarget, deltaMs);
  remoteCursorPosition = result.position;
  applyRemoteCursorVisual(remoteCursorPosition);

  if (!result.settled && remoteCursorTarget) {
    remoteCursorRaf = requestAnimationFrame(renderRemoteCursorFrame);
  }
}

function handleRemoteCursorSignal(_event, payload = {}) {
  if (payload.action === "hide") {
    clearRemoteCursorVisual();
    return;
  }

  const sentAt = Number(payload.sentAt);
  if (
    Number.isFinite(sentAt) &&
    sentAt > 0 &&
    Date.now() - sentAt > REMOTE_CURSOR_MAX_SIGNAL_AGE_MS
  ) {
    return;
  }

  remoteCursorTarget = normalizeRemoteCursorPoint(payload);
  scheduleRemoteCursorInactivityCleanup();

  if (payload.action === "click") {
    const cursor = getOrCreateRemoteCursor();
    cursor?.classList.add("is-pressed");
    if (remoteCursorPressedTimer) clearTimeout(remoteCursorPressedTimer);
    remoteCursorPressedTimer = setTimeout(() => {
      getOrCreateRemoteCursor()?.classList.remove("is-pressed");
      remoteCursorPressedTimer = null;
    }, 120);
  }

  if (!remoteCursorPosition) {
    remoteCursorPosition = { x: remoteCursorTarget.x, y: remoteCursorTarget.y };
    remoteCursorFrameAt = remoteCursorTarget.receivedAt;
    applyRemoteCursorVisual(remoteCursorPosition);
    return;
  }

  if (!remoteCursorRaf) {
    remoteCursorRaf = requestAnimationFrame(renderRemoteCursorFrame);
  }
}

ipcRenderer.on(REMOTE_CURSOR_CHANNEL, handleRemoteCursorSignal);
window.addEventListener("pagehide", clearRemoteCursorVisual);

const ICON_MINIMIZE =
  '<svg width="10" height="1" viewBox="0 0 10 1" fill="none">' +
  '<rect width="10" height="1" fill="currentColor"/></svg>';

const ICON_MAXIMIZE =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none">' +
  '<rect x="0.5" y="0.5" width="9" height="9" rx="0.5" stroke="currentColor" stroke-width="1" fill="none"/></svg>';

const ICON_RESTORE =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none">' +
  '<rect x="2" y="0" width="8" height="8" rx="0.5" stroke="currentColor" stroke-width="1" fill="none"/>' +
  '<rect x="0" y="2" width="8" height="8" rx="0.5" stroke="currentColor" stroke-width="1" fill="none" style="fill:#0a0a0a"/></svg>';

const ICON_CLOSE =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none">' +
  '<line x1="0" y1="0" x2="10" y2="10" stroke="currentColor" stroke-width="1.2"/>' +
  '<line x1="10" y1="0" x2="0" y2="10" stroke="currentColor" stroke-width="1.2"/></svg>';

function makeTitlebarBtn(iconHtml, hoverBg, title, onClick) {
  const btn = document.createElement("button");
  css(btn, {
    width: "46px",
    height: "100%",
    background: "transparent",
    border: "none",
    cursor: "default",
    color: "rgba(255,255,255,0.55)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "background 0.15s, color 0.15s",
    flexShrink: "0",
    padding: "0",
    outline: "none",
  });
  btn.title = title;
  btn.innerHTML = iconHtml;
  btn.addEventListener("mouseenter", () => {
    btn.style.background = hoverBg;
    btn.style.color = "#fff";
  });
  btn.addEventListener("mouseleave", () => {
    btn.style.background = "transparent";
    btn.style.color = "rgba(255,255,255,0.55)";
  });
  btn.addEventListener("click", onClick);
  return btn;
}

// ---------------------------------------------------------------------------
// Title bar injection
// ---------------------------------------------------------------------------

function injectTitlebar() {
  if (document.getElementById("__orion_titlebar__")) return;

  const bar = document.createElement("div");
  bar.id = "__orion_titlebar__";
  css(bar, {
    position: "fixed",
    top: "0",
    left: "0",
    right: "0",
    height: BAR_H + "px",
    zIndex: "2147483647",
    background: "#0a0a0f",
    borderBottom: "1px solid rgba(255,255,255,0.06)",
    display: "flex",
    alignItems: "center",
    userSelect: "none",
    WebkitAppRegion: "drag",
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    boxSizing: "border-box",
    opacity: "0",
    transform: "translateY(-100%)",
    transition: "opacity 0.2s, transform 0.2s",
    pointerEvents: "none",
  });

  const label = document.createElement("div");
  css(label, {
    paddingLeft: "12px",
    fontSize: "11px",
    fontWeight: "700",
    letterSpacing: "2px",
    color: "rgba(255,255,255,0.35)",
    flexGrow: "1",
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
  });
  label.textContent = "ORION";
  bar.appendChild(label);

  const btns = document.createElement("div");
  css(btns, { display: "flex", height: "100%", WebkitAppRegion: "no-drag" });

  const minimizeBtn = makeTitlebarBtn(
    ICON_MINIMIZE,
    "rgba(255,255,255,0.08)",
    "Minimize",
    () => ipcRenderer.invoke("popout-window-minimize"),
  );
  const maximizeBtn = makeTitlebarBtn(
    ICON_MAXIMIZE,
    "rgba(255,255,255,0.08)",
    "Maximize",
    () => ipcRenderer.invoke("popout-window-toggle-maximize"),
  );
  const closeBtn = makeTitlebarBtn(
    ICON_CLOSE,
    "rgba(229,9,20,0.85)",
    "Close",
    () => ipcRenderer.invoke("popout-window-close"),
  );

  btns.appendChild(minimizeBtn);
  btns.appendChild(maximizeBtn);
  btns.appendChild(closeBtn);
  bar.appendChild(btns);

  let visible = false;
  let hideTimer = null;

  const showBar = () => {
    clearTimeout(hideTimer);
    if (!visible) {
      visible = true;
      bar.style.opacity = "1";
      bar.style.transform = "translateY(0)";
      bar.style.pointerEvents = "auto";
      sensor.style.pointerEvents = "none";
    }
    hideTimer = setTimeout(hideBar, 2500);
  };

  const hideBar = () => {
    if (visible) {
      visible = false;
      bar.style.opacity = "0";
      bar.style.transform = "translateY(-100%)";
      bar.style.pointerEvents = "none";
      sensor.style.pointerEvents = "all";
    }
  };

  bar.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  bar.addEventListener("mouseleave", () => {
    hideTimer = setTimeout(hideBar, 2500);
  });

  const sensor = document.createElement("div");
  sensor.id = "__orion_sensor__";
  css(sensor, {
    position: "fixed",
    top: "0",
    left: "0",
    right: "0",
    height: BAR_H + "px",
    zIndex: "2147483646",
    pointerEvents: "all",
    background: "transparent",
  });
  sensor.addEventListener("mouseenter", showBar);

  document.addEventListener("mousemove", showBar);

  if (document.body) {
    document.body.insertBefore(bar, document.body.firstChild);
    document.body.appendChild(sensor);
  }

  showBar();
  injectAmbientGlow();

  ipcRenderer.invoke("popout-window-is-maximized").then((isMax) => {
    applyMaximizeIcon(maximizeBtn, isMax);
  });
  ipcRenderer.on("popout-window-maximized", (_, isMax) => {
    applyMaximizeIcon(maximizeBtn, isMax);
  });

  function applyMaximizeIcon(btn, isMax) {
    btn.title = isMax ? "Restore" : "Maximize";
    btn.innerHTML = isMax ? ICON_RESTORE : ICON_MAXIMIZE;
  }
}

function injectAmbientGlow() {
  if (document.getElementById("__orion_ambient__")) return;
  const ambient = document.createElement("div");
  ambient.id = "__orion_ambient__";
  css(ambient, { position:"fixed", inset:"0", zIndex:"2147483645", pointerEvents:"none", background:"linear-gradient(90deg,rgba(109,59,209,.22),transparent 24%,transparent 76%,rgba(22,138,164,.2))", boxShadow:"inset 54px 0 96px rgba(109,59,209,.34), inset -54px 0 96px rgba(22,138,164,.3)", transition:"box-shadow .8s ease, background .8s ease" });
  document.body?.appendChild(ambient);
  ipcRenderer.on("popout-ambient-palette", (_event, colors) => {
    if (!Array.isArray(colors) || colors.length < 2) return;
    ambient.style.boxShadow = `inset 44px 0 92px ${colors[0]}66, inset -44px 0 92px ${colors[1]}55`;
    ambient.style.background = `linear-gradient(90deg,${colors[0]}38,transparent 25%,transparent 75%,${colors[1]}34)`;
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", injectTitlebar);
} else {
  injectTitlebar();
}

let _lastUrl = location.href;
const _onNav = () => {
  if (location.href !== _lastUrl) {
    _lastUrl = location.href;
    clearRemoteCursorVisual();
    setTimeout(injectTitlebar, 50);
  }
};
const _origPush = history.pushState.bind(history);
const _origReplace = history.replaceState.bind(history);
history.pushState = (...a) => {
  _origPush(...a);
  _onNav();
};
history.replaceState = (...a) => {
  _origReplace(...a);
  _onNav();
};
window.addEventListener("popstate", _onNav);
