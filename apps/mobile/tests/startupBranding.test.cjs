'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { loader, root } = require('./helpers/animeModules.cjs');

const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');

const hashes = {
  Classic: '2cc277b1f0632d8f96ffae0c6728e446a5e6f0d5201fe7fed87e7d4dbe1cab47',
  Nebula: 'ad3a1f5bc052a0a72593f631ea98fd633aa1db01b9d038af05d305fdbce68a60',
  Minimal: 'd78b614c5f53ee82d67bf9ecc14c0aa6fc691ddfdb1fe5e6954ec01afa62b2b5',
  Layer: '9f25b49ba2ffd315f125218ea6d4f3ab20e5c9ccf3e85f8be108be775ad94bad',
  Orbit: '3d4712ed6fb5780df1ce9e7ae6b896a09894d92cf1e02de39ca38c9bf7c72d24',
  Infinity: '0ee2272dc21c1e1253e71e6fd01ea7577c1f203341fdcefce28f10b06e959119',
};
const mobiles = 'apps/mobile/';
const assetKeys = Object.keys(hashes).map(
  name => ['../../../assets/app-icons/startup/Orion-' + name + '-Startup.png', name],
);
const ready = (activeId) => ({ status: 'ready', activeId, canSwitch: true });

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function harness(t, options = {}) {
  const node = document.createElement('div');
  document.body.append(node);
  let app = createRoot(node);
  const frames = [];
  const calls = [];
  const animations = [];
  const readiness = new Map();
  const originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  let layout;
  let fontsReady = options.fontsReady !== false;
  let systemMotion = options.systemMotion === undefined ? false : options.systemMotion;
  let splash = deferred();
  let native = deferred();
  const Pass = ({ children }) => children;
  const Nil = () => null;

  function View({ onLayout, style, children }) {
    if (onLayout) layout = onLayout;
    const mark = style?.width === 82 && style?.height === 82;
    return React.createElement('div', mark ? {
      'data-mark-slot': '',
      'data-start-opacity': style.opacity.value,
    } : null, children);
  }
  function Image(props) {
    const element = React.useRef(Symbol('native image'));
    readiness.set(props.source, { ...props, element: element.current });
    return React.createElement('span', { 'data-image': props.source });
  }

  const step = (kind, value, config) => ({ kind, value, config });
  const group = (kind, steps, delay) => ({ kind, steps, delay });
  const Animated = {
    Value: class {
      constructor(value) { this.value = value; }
      setValue(value) { this.value = value; }
      interpolate(value) { return value; }
    },
    View,
    Text: ({ children }) => React.createElement('span', null, children),
    timing: (value, config) => step('timing', value, config),
    spring: (value, config) => step('spring', value, config),
    delay: (delay) => ({ kind: 'delay', delay }),
    parallel: (steps) => group('parallel', steps),
    stagger: (delay, steps) => group('stagger', steps, delay),
    sequence: (steps) => ({
      start: (finish) => animations.push({ steps, finish }),
      stop() {},
    }),
  };

  const load = loader({
    react: React,
    ...Object.fromEntries(assetKeys),
    'react-native': {
      Animated, View, Image, Text: Animated.Text,
      StyleSheet: { absoluteFill: {}, create: value => value },
      Easing: { cubic: 'cubic', quad: 'quad', out: x => 'out ' + x, inOut: x => 'inOut ' + x },
      Platform: { OS: 'android', Version: options.sdk ?? 33 },
      useWindowDimensions: () => ({ width: 390, height: 844 }),
    },
    'expo-modules-core': { requireOptionalNativeModule: name => {
      calls.push(['module', name]);
      if (options.missing) return null;
      return {
        readState: () => { calls.push(['read']); return native.promise; },
        applyIcon: () => assert.fail('Startup cannot change launcher identity'),
        reconcile: () => assert.fail('Startup cannot initiate launcher recovery'),
      };
    } },
    'expo-router': { Stack: Object.assign(Pass, { Screen: Nil }), usePathname: () => '/' },
    'expo-splash-screen': {
      preventAutoHideAsync: () => Promise.resolve(),
      setOptions: options => { assert.deepEqual(options, { duration: 0, fade: false }); },
      hideAsync: () => { calls.push(['hide']); return splash.promise; },
    },
    'expo-font': { useFonts: () => [fontsReady, null] },
    'expo-linear-gradient': { LinearGradient: Nil },
    'expo-status-bar': { StatusBar: Nil },
    'react-native-gesture-handler': { GestureHandlerRootView: Pass },
    'react-native-safe-area-context': { SafeAreaProvider: Pass, useSafeAreaInsets: () => ({ top: 0 }) },
    '@expo-google-fonts/inter': {},
    '@expo-google-fonts/outfit': {},
    '@expo-google-fonts/space-grotesk': {},
    '@orion/shared/api': { initAnilistClient() {}, initTmdbClient() {} },
    '../src/services/storageAdapter': { getMobileStorageHealth: () => ({ state: 'available' }) },
    '../src/context/ThemeContext': {
      ThemeProvider: Pass,
      useOrionTheme: () => ({
        theme: { background: '#08070c' },
        preferences: { reducedMotion: !!options.reduced },
        systemReducedMotion: systemMotion,
      }),
    },
    '../context/ThemeContext': {
      useOrionTheme: () => ({
        theme: { background: '#08070c', accent: '#e50914' },
        preferences: { reducedMotion: !!options.reduced },
        systemReducedMotion: systemMotion,
      }),
    },
    '../src/features/releaseWelcome/ReleaseWelcomeBoundary': {
      ReleaseWelcomeBoundary: ({ active, children }) =>
        React.createElement('div', { 'data-welcome-active': String(active) }, children),
    },
    '../src/features/account/LibraryProfileContext': {
      LibraryProfileProvider: Pass,
      useOrionLibraryProfile: () => ({ presentationReady: true, scopeId: 'fixture', storage: {} }),
    },
    ...Object.fromEntries([
      'PerformanceProvider:context/PerformanceContext',
      'NetworkProvider:context/NetworkContext',
      'AccountProvider:context/AccountContext',
      'LibraryProvider:context/LibraryContext',
      'OrionSyncPolicyProvider:features/account/SyncPolicyContext',
      'MobileDownloadAvailabilityProvider:features/downloads/MobileDownloadAvailabilityContext',
      ...['MyList', 'Watched', 'ViewingActivity'].map(n => n + 'SteadyStateSyncProvider:features/account/' + n + 'SteadyStateSync'),
    ].map(pair => {
      const [name, module] = pair.split(':');
      return ['../src/' + module, { [name]: Pass }];
    })),
    ...Object.fromEntries([
      'FeedbackDiagnosticsBridge:features/feedback/FeedbackDiagnosticsBridge',
      'LibraryExchangeDialog:features/library/LibraryExchangeDialog',
      'OrionDialog:components/OrionDialog',
      'LibraryRuntimeTransitionOverlay:features/library/libraryRuntimeTransitionOverlay',
      'OfflineBanner:components/OfflineBanner',
      'StorageUnavailableScreen:components/StorageUnavailableScreen',
      'MobileDiagnosticsBridge:components/MobileDiagnosticsBridge',
      'GlobalSearchShortcut:components/GlobalSearchShortcut',
      'MobileDownloadEngineCoordinator:features/downloads/MobileDownloadEngineCoordinator',
      'MobileNotificationCoordinator:features/notifications/MobileNotificationCoordinator',
      'MobileNotificationResponseRouter:features/notifications/MobileNotificationResponseRouter',
      'MobileUpdateAnnouncementBanner:features/updates/MobileUpdateAnnouncementBanner',
      'MobileWatchedSummaryCoordinator:features/library/MobileWatchedSummaryCoordinator',
      'MobileArtworkCacheCoordinator:features/library/MobileArtworkCacheCoordinator',
    ].map(pair => {
      const [name, module] = pair.split(':');
      return ['../src/' + module, { [name]: Nil }];
    })),
  });

  const RootLayout = load(mobiles + 'app/_layout.tsx').default;
  const render = () => {
    const tree = React.createElement(RootLayout);
    app.render(options.strict ? React.createElement(React.StrictMode, null, tree) : tree);
  };
  const unmount = async () => {
    if (app) { await act(() => app.unmount()); app = undefined; }
  };
  t.after(async () => {
    await unmount();
    node.remove();
    globalThis.requestAnimationFrame = originalRaf;
  });
  return {
    node, calls, frames, readiness, animations, load,
    render: () => act(render),
    fonts: () => act(() => { fontsReady = true; render(); }),
    setSystemMotion: value => act(() => { systemMotion = value; render(); }),
    layout: () => act(() => layout()),
    activate: () => act(() => frames.shift()()),
    get native() { return native; },
    get splash() { return splash; },
    unmount,
    remount: async () => { app = createRoot(node); splash = deferred(); native = deferred(); await act(render); },
    image: () => node.querySelector('[data-image]')?.dataset.image ?? null,
    mark: () => node.querySelector('[data-mark-slot]'),
    welcome: () => node.querySelector('[data-welcome-active]')?.dataset.welcomeActive,
  };
}

test('static startup mapping uses all six approved 512px RGBA hashes', (t) => {
  const h = harness(t);
  const { STARTUP_MARKS } = h.load(mobiles + 'src/features/appIcon/startupBranding.ts');
  assert.deepEqual(Object.keys(STARTUP_MARKS), Object.keys(hashes).map(name => name.toLowerCase()));
  for (const [name, expected] of Object.entries(hashes)) {
    assert.equal(STARTUP_MARKS[name.toLowerCase()], name);
    const bytes = fs.readFileSync(path.join(root, mobiles, 'assets/app-icons/startup/Orion-' + name + '-Startup.png'));
    assert.equal(bytes.readUInt32BE(16), 512);
    assert.equal(bytes.readUInt32BE(20), 512);
    assert.equal(bytes[25], 6);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
  }
});

test('verified identity can load during the existing font gate, then stays mounted at activation', async (t) => {
  const h = harness(t, { fontsReady: false });
  await h.render();
  assert.deepEqual(h.calls, [['module', 'OrionAppIcon'], ['read']]);
  await act(() => h.native.resolve(ready('nebula')));
  assert.equal(h.image(), null);
  await h.fonts();
  assert.equal(h.mark().dataset.startOpacity, '0');
  assert.equal(h.image(), 'Nebula');
  const staged = h.readiness.get('Nebula');
  assert.equal(staged.fadeDuration, 0);
  await h.layout();
  await h.layout();
  assert.equal(h.animations.length, 0);
  await act(() => h.splash.resolve());
  assert.equal(h.frames.length, 1);
  assert.equal(h.animations.length, 0);
  await act(() => staged.onLoad());
  await h.activate();
  assert.equal(h.image(), 'Nebula');
  assert.equal(h.readiness.get('Nebula').element, staged.element);
  assert.deepEqual(h.calls, [['module', 'OrionAppIcon'], ['read'], ['hide']]);
  const [sequence] = h.animations;
  assert.deepEqual(sequence.steps.map(s => s.kind), ['parallel', 'stagger', 'timing', 'delay', 'timing']);
  assert.deepEqual(sequence.steps[0].steps.map(s => [s.kind, s.config.duration, s.config.useNativeDriver]), [
    ['timing', 320, true], ['spring', undefined, true], ['timing', 520, true], ['timing', 620, true],
  ]);
  assert.equal(sequence.steps[0].steps[1].config.speed, 16);
  assert.equal(sequence.steps[0].steps[1].config.bounciness, 4);
  assert.equal(sequence.steps[1].delay, 68);
  assert.deepEqual(sequence.steps[1].steps.map(s => s.config.duration), Array(5).fill(220));
  assert.deepEqual(sequence.steps.slice(2).map(s => s.config?.duration ?? s.delay), [240, 250, 260]);
  await act(() => staged.onError());
  assert.equal(h.image(), 'Nebula');
  assert.equal(h.welcome(), 'false');
  await act(() => sequence.finish({ finished: true }));
  assert.equal(h.mark(), null);
  assert.equal(h.welcome(), 'true');
});

test('a never-ready native read falls back to Classic after the bounded wait', async (t) => {
  const h = harness(t, { strict: true });
  await h.render();
  await h.layout();
  await act(() => new Promise(resolve => setTimeout(resolve, 180)));
  await act(() => h.splash.reject(new Error('splash could not hide')));
  await h.activate();
  assert.ok(h.mark());
  assert.equal(h.animations.length, 1);
  assert.equal(h.image(), 'Classic');
  await act(() => h.native.resolve(ready('orbit')));
  assert.equal(h.image(), 'Classic');
  assert.equal(h.animations.length, 1);
  assert.equal(h.calls.filter(([kind]) => kind === 'read').length, 1);
});

for (const loadState of ['missing load event', 'load error', 'error after readiness']) {
  test('the intro displays a mark at handoff: ' + loadState, async (t) => {
    const h = harness(t);
    await h.render();
    await act(() => h.native.resolve(ready('layer')));
    const staged = h.readiness.get('Layer');
    await act(() => {
      if (loadState === 'error after readiness') staged.onLoad();
      if (loadState !== 'missing load event') staged.onError();
    });
    await h.layout();
    await act(() => h.splash.resolve());
    await h.activate();
    assert.ok(h.mark());
    const expected = loadState === 'missing load event' ? 'Layer' : 'Classic';
    assert.equal(h.image(), expected);
    await act(() => staged.onLoad());
    assert.equal(h.image(), expected);
  });
}

for (const options of [
  { sdk: 32, expectedCalls: [] },
  { missing: true, expectedCalls: [['module', 'OrionAppIcon']] },
  { result: { status: 'policyBlocked', activeId: 'orbit', canSwitch: false } },
  { result: { status: 'recoveryRequired', activeId: null, canSwitch: false } },
  { result: ready('not-an-icon') },
  { readError: true },
]) {
  const label = options.sdk ?? (options.missing ? 'missing module' : options.result?.status ?? 'rejected read');
  test('no preview is staged for an unverified identity: ' + label, async (t) => {
    const h = harness(t, options);
    await h.render();
    if (options.result) await act(() => h.native.resolve(options.result));
    if (options.readError) await act(() => h.native.reject(new Error('unavailable')));
    if (options.expectedCalls) assert.deepEqual(h.calls, options.expectedCalls);
    assert.equal(h.image(), null);
    await h.layout();
    await act(() => h.splash.resolve());
    await h.activate();
    assert.ok(h.mark());
    assert.equal(h.animations.length, 1);
    assert.equal(h.image(), 'Classic');
  });
}

test('an undecoded selected mark falls back to Classic on a post-handoff error', async (t) => {
  const h = harness(t);
  await h.render();
  await act(() => h.native.resolve(ready('orbit')));
  await h.layout();
  await act(() => h.splash.resolve());
  await h.activate();
  assert.equal(h.image(), 'Orbit');
  await act(() => h.readiness.get('Orbit').onError());
  assert.equal(h.image(), 'Classic');
  assert.equal(h.animations.length, 1);
});

test('late motion-policy changes do not replay the startup lettering', async (t) => {
  const h = harness(t);
  await h.render();
  await act(() => h.native.resolve(ready('orbit')));
  await h.layout();
  await act(() => h.splash.resolve());
  await h.activate();
  const [sequence] = h.animations;
  assert.equal(sequence.steps[0].kind, 'parallel');
  await h.setSystemMotion(true);
  await h.setSystemMotion(false);
  assert.equal(h.animations.length, 1);
  await act(() => sequence.finish({ finished: true }));
  assert.equal(h.welcome(), 'true');
});

test('old root and image callbacks cannot commit the same identity in a remounted root', async (t) => {
  const h = harness(t);
  await h.render();
  await act(() => h.native.resolve(ready('minimal')));
  const staleImage = h.readiness.get('Minimal');
  await h.layout();
  await act(() => h.splash.resolve());
  await h.unmount();
  await h.remount();
  await act(() => h.native.resolve(ready('minimal')));
  assert.equal(h.image(), 'Minimal');
  await h.activate();
  assert.equal(h.animations.length, 0);
  await act(() => staleImage.onLoad());
  await h.layout();
  await act(() => h.splash.resolve());
  await h.activate();
  assert.equal(h.image(), 'Minimal');
  assert.equal(h.animations.length, 1);
});

test('a native result from a disposed root does not stage an image in the next root', async (t) => {
  const h = harness(t);
  await h.render();
  const oldRead = h.native;
  await h.unmount();
  await h.remount();
  await act(() => oldRead.resolve(ready('orbit')));
  assert.equal(h.image(), null);
  await act(() => h.native.resolve(ready('classic')));
  assert.equal(h.image(), 'Classic');
  await act(() => h.readiness.get('Classic').onLoad());
  await h.layout();
  await act(() => h.splash.resolve());
  await h.activate();
  assert.equal(h.image(), 'Classic');
});

for (const motion of [{ reduced: true }, { systemMotion: true }, { systemMotion: null }]) {
  test('reduced motion preserves the 180 ms hold and 130 ms fade: ' + JSON.stringify(motion), async (t) => {
    const h = harness(t, motion);
    await h.render();
    await act(() => h.native.resolve(ready('infinity')));
    const staged = h.readiness.get('Infinity');
    await act(() => staged.onLoad());
    await h.layout();
    await act(() => h.splash.resolve());
    await h.activate();
    assert.equal(h.image(), 'Infinity');
    const [sequence] = h.animations;
    assert.deepEqual(sequence.steps.map(s => [s.kind, s.config?.duration ?? s.delay]), [['delay', 180], ['timing', 130]]);
    assert.equal(sequence.steps[1].config.useNativeDriver, true);
    await act(() => sequence.finish({ finished: true }));
    assert.equal(h.welcome(), 'true');
  });
}
