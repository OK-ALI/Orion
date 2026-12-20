const fs = require("fs");
const path = require("path");
const { app, ipcMain, nativeImage, shell } = require("electron");

const IDENTITIES = Object.freeze([
  { id: "classic", label: "Classic", description: "Original Orion emblem" },
  { id: "nebula", label: "Nebula", description: "Cosmic violet glow" },
  { id: "minimal", label: "Minimal", description: "Clean monochrome ring" },
  { id: "layer", label: "Layer", description: "Layered depth geometry" },
  { id: "orbit", label: "Orbit", description: "Orbital horizon mark" },
  { id: "infinity", label: "Infinity", description: "Endless loop emblem" },
]);

const VALID_IDS = new Set(IDENTITIES.map((entry) => entry.id));

function normalizeIconId(value) {
  return typeof value === "string" && VALID_IDS.has(value) ? value : "classic";
}

function createAppIconController({ rootDir, getMainWindow, tray }) {
  const iconsBaseDir = () =>
    app.isPackaged
      ? path.join(process.resourcesPath, "icons")
      : path.join(rootDir, "public", "icons");

  const statePath = () => path.join(app.getPath("userData"), "app-icon.json");

  function getIconPaths(iconId) {
    const id = normalizeIconId(iconId);
    const dir = path.join(iconsBaseDir(), id);
    return {
      id,
      ico: path.join(dir, "icon.ico"),
      png: path.join(dir, "icon.png"),
      preview: path.join(dir, "preview.png"),
    };
  }

  function readSelectedId() {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath(), "utf8"));
      return normalizeIconId(raw?.iconId);
    } catch {
      return "classic";
    }
  }

  function writeSelectedId(iconId) {
    const id = normalizeIconId(iconId);
    fs.mkdirSync(path.dirname(statePath()), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify({ iconId: id }, null, 2) + "\n", "utf8");
    return id;
  }

  function updateShortcuts(icoPath) {
    if (process.platform !== "win32" || !app.isPackaged || !fs.existsSync(icoPath)) return 0;
    const candidates = [
      path.join(app.getPath("desktop"), "Orion.lnk"),
      path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Orion.lnk"),
      path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Orion", "Orion.lnk"),
    ];
    let updated = 0;
    for (const shortcutPath of candidates) {
      if (!fs.existsSync(shortcutPath)) continue;
      try {
        const existing = shell.readShortcutLink(shortcutPath);
        if (existing?.target && path.resolve(existing.target) === path.resolve(process.execPath)) {
          shell.writeShortcutLink(shortcutPath, "update", { icon: icoPath, iconIndex: 0 });
          updated += 1;
        }
      } catch {
        // Shortcut updates are best-effort and must never break runtime switching.
      }
    }
    return updated;
  }

  function applyIcon(iconId) {
    const paths = getIconPaths(iconId);
    const windowIconPath = process.platform === "win32" && fs.existsSync(paths.ico) ? paths.ico : paths.png;
    const mainWindow = getMainWindow?.();
    if (mainWindow && !mainWindow.isDestroyed() && fs.existsSync(windowIconPath)) {
      try {
        const image = nativeImage.createFromPath(windowIconPath);
        if (!image.isEmpty()) mainWindow.setIcon(image);
      } catch {
        // Window icon update failure must never disrupt playback.
      }
    }
    if (tray?.setIcon && fs.existsSync(paths.png)) {
      tray.setIcon(paths.png);
    }
    const shortcutsUpdated = updateShortcuts(paths.ico);
    return { id: paths.id, shortcutsUpdated };
  }

  function getPreviewDataUrl(iconId) {
    try {
      const { preview, png } = getIconPaths(iconId);
      const file = fs.existsSync(preview) ? preview : png;
      if (!fs.existsSync(file)) return "";
      const base64 = fs.readFileSync(file).toString("base64");
      return `data:image/png;base64,${base64}`;
    } catch {
      return "";
    }
  }

  function listIcons() {
    const activeId = readSelectedId();
    return IDENTITIES.map((entry) => ({
      ...entry,
      active: entry.id === activeId,
      previewDataUrl: getPreviewDataUrl(entry.id),
    }));
  }

  function registerIpc() {
    ipcMain.handle("app-icon:list", () => listIcons());
    ipcMain.handle("app-icon:get", () => ({ id: readSelectedId() }));
    ipcMain.handle("app-icon:set", (_, requestedId) => {
      if (typeof requestedId !== "string" || !VALID_IDS.has(requestedId)) {
        return { ok: false, error: "Invalid icon selection.", id: readSelectedId() };
      }
      const id = writeSelectedId(requestedId);
      const applied = applyIcon(id);
      return { ok: true, id, shortcutsUpdated: applied.shortcutsUpdated };
    });
  }

  return {
    getInitialWindowIconPath: () => {
      const paths = getIconPaths(readSelectedId());
      return process.platform === "win32" && fs.existsSync(paths.ico) ? paths.ico : paths.png;
    },
    getInitialTrayIconPath: () => getIconPaths(readSelectedId()).png,
    readSelectedId,
    applySaved: () => applyIcon(readSelectedId()),
    registerIpc,
  };
}

module.exports = { createAppIconController, IDENTITIES, normalizeIconId };
