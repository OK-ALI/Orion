const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const mobileRoot = path.resolve(__dirname, '..');
const iconIds = ['classic', 'nebula', 'minimal', 'layer', 'orbit', 'infinity'];
const densities = [
  ['mdpi', 24],
  ['hdpi', 36],
  ['xhdpi', 48],
  ['xxhdpi', 72],
  ['xxxhdpi', 96],
];

function decodePngMeta(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const idatParts = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    if (type === 'IDAT') idatParts.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const stride = width * 4;
  let transparentPixels = 0;
  let whiteOpaquePixels = 0;
  let nonWhiteVisiblePixels = 0;
  // Unfilter scanlines (standard PNG filters 0-4)
  const prev = Buffer.alloc(stride);
  const curr = Buffer.alloc(stride);
  let pos = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const val = raw[pos++];
      const a = x >= 4 ? curr[x - 4] : 0;
      const b = prev[x];
      const c = x >= 4 ? prev[x - 4] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(a, b, c)) & 0xff;
      curr[x] = out;
    }
    for (let i = 0; i < width; i++) {
      const r = curr[i * 4];
      const g = curr[i * 4 + 1];
      const b = curr[i * 4 + 2];
      const a = curr[i * 4 + 3];
      if (a === 0) transparentPixels++;
      else if (a >= 200 && r === 255 && g === 255 && b === 255) whiteOpaquePixels++;
      else if (a >= 200 && (r !== 255 || g !== 255 || b !== 255)) nonWhiteVisiblePixels++;
    }
    curr.copy(prev);
  }
  return { width, height, bitDepth, colorType, total: width * height, transparentPixels, whiteOpaquePixels, nonWhiteVisiblePixels };
}

test('all 6 monochrome notification small icons exist across 5 densities as transparent white masks', () => {
  for (const [density, size] of densities) {
    for (const id of iconIds) {
      const file = path.join(mobileRoot, 'android/app/src/main/res', `drawable-${density}`, `orion_notification_icon_${id}.png`);
      assert.equal(fs.existsSync(file), true, `Missing ${file}`);
      const meta = decodePngMeta(fs.readFileSync(file));
      assert.equal(meta.width, size, `${id}@${density} width`);
      assert.equal(meta.height, size, `${id}@${density} height`);
      assert.equal(meta.bitDepth, 8, `${id}@${density} bitDepth`);
      assert.equal(meta.colorType, 6, `${id}@${density} must be RGBA`);
      assert.equal(meta.nonWhiteVisiblePixels, 0, `${id}@${density} must stay pure white silhouette`);
      assert.ok(meta.transparentPixels > meta.total * 0.3, `${id}@${density} must have transparent padding`);
      assert.ok(meta.whiteOpaquePixels > meta.total * 0.04, `${id}@${density} must have visible glyph`);
    }
  }
});

test('buildMobileNotificationTargetUriV1 and dynamic Android delivery behave cleanly with fallback', async () => {
  const ts = require('typescript');
  const source = fs.readFileSync(path.join(mobileRoot, 'src/services/mobileNotifications.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  function loadModule({ os = 'android', nativePresent = null, granted = true }) {
    const nativeCalls = [];
    const expoCalls = [];
    const storage = new Map();
    const rnMock = {
      Platform: { OS: os },
      NativeModules: nativePresent
        ? { OrionNotificationIcon: { presentLocalNotification: async (...args) => { nativeCalls.push(args); return nativePresent(...args); } } }
        : {},
    };
    const notificationsMock = {
      AndroidImportance: { DEFAULT: 3, LOW: 2, HIGH: 4 },
      setNotificationHandler() {},
      setNotificationChannelAsync: async () => {},
      getPermissionsAsync: async () => ({ granted, status: granted ? 'granted' : 'denied' }),
      requestPermissionsAsync: async () => ({ granted, status: granted ? 'granted' : 'denied' }),
      scheduleNotificationAsync: async (req) => { expoCalls.push(req); return 'expo-id'; },
    };
    const storageMock = {
      mmkvStorageAdapter: {
        get: (k) => storage.get(k) ?? null,
        set: (k, v) => storage.set(k, v),
        getString: (k) => storage.get(k) ?? null,
      },
    };
    const mod = { exports: {} };
    const fn = new Function('require', 'module', 'exports', transpiled);
    fn((id) => {
      if (id === 'react-native') return rnMock;
      if (id === './storageAdapter') return storageMock;
      if (id === 'expo-notifications') return notificationsMock;
      throw new Error(`Unexpected require: ${id}`);
    }, mod, mod.exports);
    return { api: mod.exports, nativeCalls, expoCalls };
  }

  const { api } = loadModule({});
  assert.equal(api.buildMobileNotificationTargetUriV1({ target: 'home' }), 'orion:///');
  assert.equal(api.buildMobileNotificationTargetUriV1({ target: 'downloads' }), 'orion://downloads');
  assert.equal(api.buildMobileNotificationTargetUriV1({ target: 'settings', section: 'notifications' }), 'orion://settings?section=notifications');
  assert.equal(api.buildMobileNotificationTargetUriV1({ target: 'media', mediaId: '550', mediaType: 'movie' }), 'orion://media/550?type=movie');
  assert.equal(
    api.buildMobileNotificationTargetUriV1({ target: 'discover', feed: 'upcoming', mediaType: 'tv', region: 'asian', genreId: 18 }),
    'orion://discover?feed=upcoming&mediaType=tv&region=asian&label=Coming%20Soon&genreId=18',
  );

  // 1) Native module succeeds -> posts once natively, never duplicates via expo-notifications
  const okRun = loadModule({ os: 'android', nativePresent: () => true });
  okRun.api.setMobileNotificationsEnabledV1(true);
  okRun.api.setMobileNotificationCategoryV1('downloads', true);
  assert.equal(await okRun.api.deliverMobileNotificationV1({
    category: 'downloads',
    dedupeKey: 'dl-1',
    title: 'Download ready',
    body: 'Movie saved offline.',
    target: { target: 'downloads' },
  }), true);
  assert.equal(okRun.nativeCalls.length, 1);
  assert.equal(okRun.expoCalls.length, 0);
  assert.equal(okRun.nativeCalls[0][2], 'orion-downloads');
  assert.equal(okRun.nativeCalls[0][3], 'orion://downloads');
  assert.equal(await okRun.api.sendMobileNotificationSelfTestV1(), true);
  assert.equal(okRun.nativeCalls.length, 2);
  assert.equal(okRun.expoCalls.length, 0);
  assert.equal(okRun.nativeCalls[1][3], 'orion://settings?section=notifications');

  // 2) Native module denies/fails -> returns false without falling back to double-post
  const deniedRun = loadModule({ os: 'android', nativePresent: () => false });
  assert.equal(await deniedRun.api.sendMobileNotificationSelfTestV1(), false);
  assert.equal(deniedRun.nativeCalls.length, 1);
  assert.equal(deniedRun.expoCalls.length, 0);

  // 3) Native module absent -> falls back cleanly to expo-notifications
  const fallbackRun = loadModule({ os: 'android', nativePresent: null });
  assert.equal(await fallbackRun.api.sendMobileNotificationSelfTestV1(), true);
  assert.equal(fallbackRun.nativeCalls.length, 0);
  assert.equal(fallbackRun.expoCalls.length, 1);
});

test('OrionNotificationIconPackage mirrors all 6 LauncherIcon aliases and safely falls back to classic', () => {
  const ktPath = path.join(mobileRoot, 'android/app/src/main/java/com/okali/orion/OrionNotificationIconPackage.kt');
  const source = fs.readFileSync(ktPath, 'utf8');
  for (const [id, suffix] of [
    ['classic', 'LauncherClassic'],
    ['nebula', 'LauncherNebula'],
    ['minimal', 'LauncherMinimal'],
    ['layer', 'LauncherLayer'],
    ['orbit', 'LauncherOrbit'],
    ['infinity', 'LauncherInfinity'],
  ]) {
    assert.ok(source.includes(`"${id}" to "${suffix}"`), `Missing alias mapping ${id} -> ${suffix}`);
  }
  assert.ok(source.includes('DEFAULT_ICON_ID = "classic"'));
  assert.ok(source.includes('enabled.singleOrNull() ?: DEFAULT_ICON_ID'));
  assert.ok(source.includes('candidate.startsWith("orion://")'));
  assert.ok(source.includes('PendingIntent.FLAG_IMMUTABLE'));
  assert.ok(source.includes('and 0x7fffffff'));
  assert.ok(!source.includes('abs('));
  assert.ok(source.includes('0x4f522000'));
});

test('MainApplication registers OrionNotificationIconPackage and OrionDownloadNotifications uses it', () => {
  const appSource = fs.readFileSync(path.join(mobileRoot, 'android/app/src/main/java/com/okali/orion/MainApplication.kt'), 'utf8');
  assert.ok(appSource.includes('add(OrionNotificationIconPackage())'));

  const dlSource = fs.readFileSync(path.join(mobileRoot, 'android/app/src/main/java/com/okali/orion/playback/OrionDownloadNotifications.kt'), 'utf8');
  assert.ok(dlSource.includes('import com.okali.orion.OrionNotificationIcon'));
  assert.ok(dlSource.includes('.setSmallIcon(OrionNotificationIcon.smallIconRes(context, activeIconId))'));
  assert.ok(dlSource.includes('.setLargeIcon(OrionNotificationIcon.largeIconBitmap(context, activeIconId))'));
  assert.ok(!dlSource.includes('.setSmallIcon(R.mipmap.ic_launcher)'));
});

test('mobileNotifications routes Android alerts via OrionNotificationIcon with safe fallback and valid orion:// URIs', () => {
  const tsSource = fs.readFileSync(path.join(mobileRoot, 'src/services/mobileNotifications.ts'), 'utf8');
  assert.ok(tsSource.includes('OrionNotificationIcon?: AndroidNotificationIconModule'));
  assert.ok(tsSource.includes('export function buildMobileNotificationTargetUriV1'));
  assert.ok(tsSource.includes("orion://downloads"));
  assert.ok(tsSource.includes("orion://settings?section="));
  assert.ok(tsSource.includes("orion://media/"));
  assert.ok(tsSource.includes("orion://discover?"));
  assert.ok(!tsSource.includes('URLSearchParams'), 'Avoid URLSearchParams dependency in Hermes/host mocks');
  assert.ok(tsSource.includes('if (nativePresented === false) return false;'));
  assert.ok(tsSource.includes('if (nativePresented !== true)'));
  assert.ok(tsSource.includes('Notifications.scheduleNotificationAsync'));
  // Ensure both deliverMobileNotificationV1 and sendMobileNotificationSelfTestV1 go through dynamic helper
  const calls = tsSource.match(/presentDynamicAndroidNotification\(/g) || [];
  assert.equal(calls.length, 3, '1 definition + 2 callers (deliver + self-test)');
});
