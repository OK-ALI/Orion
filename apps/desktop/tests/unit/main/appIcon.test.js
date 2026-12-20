const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const ROOT_DIR = path.resolve(__dirname, "../../..");

function loadWithMockElectron() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "orion-icon-test-"));
  const handlers = new Map();
  const calls = { windowIcons: [], trayIcons: [] };
  const fakeWindow = {
    isDestroyed: () => false,
    setIcon: (img) => calls.windowIcons.push(img.path),
  };
  const fakeTray = {
    setIcon: (p) => calls.trayIcons.push(p),
  };
  const mockElectron = {
    app: {
      isPackaged: false,
      getPath: (name) => (name === "userData" ? userData : userData),
    },
    ipcMain: {
      handle: (channel, fn) => handlers.set(channel, fn),
    },
    nativeImage: {
      createFromPath: (p) => ({ path: p, isEmpty: () => !fs.existsSync(p) }),
    },
    shell: {
      readShortcutLink: () => ({}),
      writeShortcutLink: () => true,
    },
  };
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return mockElectron;
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(path.join(ROOT_DIR, "src/main/app/appIcon.js"))];
    const mod = require(path.join(ROOT_DIR, "src/main/app/appIcon.js"));
    const controller = mod.createAppIconController({
      rootDir: ROOT_DIR,
      getMainWindow: () => fakeWindow,
      tray: fakeTray,
    });
    controller.registerIpc();
    return {
      userData,
      handlers,
      calls,
      controller,
      identities: mod.IDENTITIES,
      cleanup: () => fs.rmSync(userData, { recursive: true, force: true }),
    };
  } finally {
    Module._load = origLoad;
  }
}

test("Desktop App Icon Studio includes all 6 icon packs and Orion Classic defaults", () => {
  const pub = path.join(ROOT_DIR, "public");
  for (const base of ["icon.ico", "icon.png", "brand-mark.png", "16x16.png", "256x256.png", "512x512.png"]) {
    assert.ok(fs.existsSync(path.join(pub, base)), `Missing ${base}`);
  }
  const expected = ["classic", "nebula", "minimal", "layer", "orbit", "infinity"];
  for (const id of expected) {
    for (const file of ["icon.ico", "icon.png", "preview.png"]) {
      const full = path.join(pub, "icons", id, file);
      assert.ok(fs.existsSync(full), `Missing icons/${id}/${file}`);
      assert.ok(fs.statSync(full).size > 1000, `Unexpectedly small icon: icons/${id}/${file}`);
    }
  }
});

test("App Icon IPC switches window/tray icons, persists selection, and rejects invalid IDs", () => {
  const fx = loadWithMockElectron();
  try {
    assert.equal(fx.handlers.get("app-icon:get")().id, "classic");
    const list = fx.handlers.get("app-icon:list")();
    assert.equal(list.length, 6);
    assert.ok(list.every((item) => item.previewDataUrl.startsWith("data:image/png;base64,")));

    const bad = fx.handlers.get("app-icon:set")({}, "../evil");
    assert.equal(bad.ok, false);
    assert.equal(fx.handlers.get("app-icon:get")().id, "classic");

    const ok = fx.handlers.get("app-icon:set")({}, "nebula");
    assert.equal(ok.ok, true);
    assert.equal(ok.id, "nebula");
    assert.equal(fx.handlers.get("app-icon:get")().id, "nebula");
    assert.ok(fx.calls.windowIcons.at(-1).includes(path.join("icons", "nebula", "icon.")));
    assert.ok(fx.calls.trayIcons.at(-1).includes(path.join("icons", "nebula", "icon.png")));
  } finally {
    fx.cleanup();
  }
});
