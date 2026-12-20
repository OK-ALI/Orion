'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loader, root, read } = require('./helpers/animeModules.cjs');

const prefix = 'apps/mobile/src/features/settings/';
const mocks = {
  'expo-modules-core': { requireOptionalNativeModule: () => null },
  'react-native': { Platform: { OS: 'android', Version: 33 } },
  '../glimpse/glimpsePreview': { isGlimpsePreviewEnabled: () => false },
  '../../services/storageAdapter': { mmkvStorageAdapter: { get: () => null } },
};
const load = loader(mocks);
const { APP_ICON_IDS, adaptAppIconNative, resolveAppIconCapability } = load(prefix + 'appIconNative.ts');
const { AppIconSettingsSession, appIconColumnCount, canApplyAppIcon } = load(prefix + 'appIconSettingsSession.ts');

const ready = (activeId = 'classic', status = 'ready') => ({ status, activeId, canSwitch: true });
const blocked = (activeId, status) => ({ status, activeId, canSwitch: false });
const settle = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function fixture(overrides = {}) {
  let active = 'classic';
  const calls = [];
  const native = {
    readState: async () => { calls.push('read'); return overrides.read ? overrides.read(active) : ready(active); },
    reconcile: async () => { calls.push('reconcile'); return overrides.reconcile ? overrides.reconcile(active) : ready(active); },
    applyIcon: async id => {
      calls.push(id);
      if (overrides.apply) return overrides.apply(id, value => { active = value; });
      active = id;
      return ready(id, 'applied');
    },
  };
  return { native, calls, session: new AppIconSettingsSession({ kind: 'supported', native }), setActive: id => { active = id; } };
}

test('six ordered preview identities trace to exact approved 288px PNG bytes', () => {
  const expected = {
    classic: 'bc326bcc4fb4e4ea18be923a81b8bc0ed346188111689e295857b3eb3004fba2',
    nebula: 'f8032d385c31bf319341fb2aab55fe2378dae5cf981453810b3dc8d42dfe0e81',
    minimal: 'dafd51630e4e188e384f87f8ae8575487ec3dfb21fc1a491095064c79ad27b79',
    layer: '719969a410210daedf8b820ade85119feb39d63a8845981546bd810d0cfdad4b',
    orbit: 'f5b859578e75a08d08f167e498d504b106772fe89fca48a9262ecd4e483a7f6e',
    infinity: 'da5eb5068f66943973caf9c7e17f4040a81e4e0591587d5fee66c26e3fb595e2',
  };
  assert.deepEqual(APP_ICON_IDS, Object.keys(expected));
  for (const [id, sha] of Object.entries(expected)) {
    const bytes = fs.readFileSync(path.join(root, 'apps/mobile/assets/app-icons/previews', 'orion_app_icon_' + id + '.png'));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [288, 288]);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), sha);
  }
});

test('new defaults place App Icon after Appearance and prior custom orders append it', () => {
  const architecture = load(prefix + 'settingsArchitecture.ts');
  const preferences = load(prefix + 'settingsSectionOrderPreferences.ts');
  const defaults = architecture.MOBILE_ACTIVE_SETTINGS_SECTIONS.map(section => section.id);
  const previous = defaults.filter(id => id !== 'app-icon').reverse();
  assert.equal(defaults[defaults.indexOf('appearance') + 1], 'app-icon');
  assert.deepEqual(preferences.normalizeSettingsSectionOrderPreferences(null).order, defaults);
  assert.deepEqual(preferences.normalizeSettingsSectionOrderPreferences({ order: previous }).order, [...previous, 'app-icon']);
  assert.deepEqual(preferences.normalizeSettingsSectionOrderPreferences({ order: ['app-icon', ...previous] }).order,
    ['app-icon', ...previous]);
  assert.match(read(prefix + 'SettingsSectionNavigator.tsx'), /'app-icon': 'apps-outline'/);
});

test('bridge rejects unknown status, wrong identity, contradictory flags and wrong operation replies', async () => {
  let answer = ready();
  const bridge = adaptAppIconNative({
    readState: async () => answer, applyIcon: async () => answer, reconcile: async () => answer,
  });
  assert.deepEqual(await bridge.readState(), ready());
  for (const invalid of [null, ready('horizon'), ready(null), ready('classic', 'applied'), blocked('classic', 'ready'),
    { ...ready(), canSwitch: 'true' }, { ...ready(), status: 'unavailable' }, { status: 'ready', canSwitch: true }]) {
    answer = invalid;
    await assert.rejects(bridge.readState(), /Invalid launcher response/);
  }
  answer = blocked('nebula', 'applied');
  assert.deepEqual(await bridge.applyIcon('nebula'), answer);
  answer = ready('nebula', 'reconciled');
  assert.deepEqual(await bridge.reconcile(), answer);
  await assert.rejects(bridge.applyIcon('nebula'), /Invalid launcher response/);
});

test('API 24–32 retains Classic and never loads or dispatches the bridge', async () => {
  for (const api of [24, 32]) {
    const cap = resolveAppIconCapability('android', api, () => assert.fail('Native load'));
    const session = new AppIconSettingsSession(cap);
    session.open(true);
    session.select('orbit');
    await session.apply();
    assert.equal(session.getSnapshot().phase, 'unsupported');
    assert.equal(session.getSnapshot().active, 'classic');
    assert.equal(session.getSnapshot().pending, 'classic');
    assert.equal(canApplyAppIcon(session.getSnapshot()), false);
  }
});

test('non-Android, missing, incomplete and throwing bridges stay unavailable', () => {
  for (const cap of [
    resolveAppIconCapability('ios', 33, () => assert.fail('Native load')),
    resolveAppIconCapability('android', 33, () => null),
    resolveAppIconCapability('android', 33, () => ({ readState() {} })),
    resolveAppIconCapability('android', 33, () => { throw new Error('module missing'); }),
  ]) {
    const session = new AppIconSettingsSession(cap);
    session.open(true);
    assert.equal(session.getSnapshot().phase, 'unavailable');
    assert.equal(session.getSnapshot().active, null);
    assert.equal(session.canRefresh, false);
  }
});

test('tap changes pending only; double Apply dispatches once and waits for independent readback', async () => {
  const result = deferred();
  const readback = deferred();
  const f = fixture({ apply: () => result.promise, read: id => id === 'nebula' ? readback.promise : ready(id) });
  f.session.open(true);
  assert.equal(canApplyAppIcon(f.session.getSnapshot()), false);
  await settle();
  assert.equal(canApplyAppIcon(f.session.getSnapshot()), false);
  f.session.select('nebula');
  assert.equal(f.session.getSnapshot().active, 'classic');
  assert.equal(f.session.getSnapshot().pending, 'nebula');
  assert.deepEqual(f.calls, ['reconcile', 'read']);
  const applying = f.session.apply();
  await f.session.apply();
  assert.equal(canApplyAppIcon(f.session.getSnapshot()), false);
  f.setActive('nebula');
  result.resolve(ready('nebula', 'applied'));
  await settle();
  assert.equal(f.session.getSnapshot().notice, null);
  readback.resolve(ready('nebula'));
  await applying;
  assert.equal(f.session.getSnapshot().active, 'nebula');
  assert.match(f.session.getSnapshot().notice, /App icon applied/);
  assert.deepEqual(f.calls, ['reconcile', 'read', 'nebula', 'read']);
});

test('false success, thrown calls and unknown readback never claim an unverified identity', async () => {
  let attempt = 0;
  const falseSuccess = fixture({ apply: async id => ready(id, 'applied') });
  falseSuccess.session.open(true);
  await settle();
  falseSuccess.session.select('orbit');
  await falseSuccess.session.apply();
  assert.equal(falseSuccess.session.getSnapshot().active, 'classic');
  assert.equal(falseSuccess.session.getSnapshot().phase, 'blocked');
  assert.match(falseSuccess.session.getSnapshot().notice, /could not confirm/);
  const rejected = fixture({ apply: async (id, set) => { set(id); throw Error('interrupted reply'); } });
  rejected.session.open(true);
  await settle();
  rejected.session.select('orbit');
  await rejected.session.apply();
  assert.equal(rejected.session.getSnapshot().active, 'orbit');
  assert.equal(rejected.session.getSnapshot().phase, 'blocked');
  assert.equal(rejected.calls.filter(call => call === 'orbit').length, 1);
  const noReadback = fixture({ read: id => {
    if (++attempt > 1) throw Error('readback unavailable');
    return ready(id);
  } });
  noReadback.session.open(true);
  await settle();
  noReadback.session.select('orbit');
  await noReadback.session.apply();
  assert.equal(noReadback.session.getSnapshot().active, null);
  assert.equal(canApplyAppIcon(noReadback.session.getSnapshot()), false);
});

test('failed reconciliation blocks switching even if PackageManager has a single active icon', async () => {
  const f = fixture({ reconcile: () => blocked('classic', 'persistenceFailed') });
  f.session.open(true);
  await settle();
  f.session.select('minimal');
  await f.session.apply();
  assert.equal(f.session.getSnapshot().active, 'classic');
  assert.equal(f.session.getSnapshot().phase, 'blocked');
  assert.deepEqual(f.calls, ['reconcile', 'read']);
});

test('foreground refresh follows confirmed native state and preserves an outstanding choice', async () => {
  const f = fixture();
  f.session.open(true);
  await settle();
  f.session.select('infinity');
  f.session.setForeground(false);
  f.setActive('layer');
  await f.session.apply();
  f.session.setForeground(true);
  await settle();
  assert.equal(f.session.getSnapshot().active, 'layer');
  assert.equal(f.session.getSnapshot().pending, 'infinity');
  assert.equal(canApplyAppIcon(f.session.getSnapshot()), true);
  f.session.close();
  f.session.open(true);
  await settle();
  assert.equal(f.session.getSnapshot().pending, 'layer');
});

test('stale read is discarded after leaving and reopening; the next refresh supplies active state', async () => {
  const old = deferred();
  let first = true;
  const f = fixture({ read: id => {
    if (first) { first = false; return old.promise; }
    return ready(id);
  } });
  f.session.open(true);
  await settle();
  f.session.close();
  f.session.open(true);
  f.setActive('orbit');
  const seen = [];
  f.session.subscribe(() => seen.push(f.session.getSnapshot().active));
  old.resolve(ready('classic'));
  await settle();
  assert.equal(seen.includes('classic'), false);
  assert.equal(f.session.getSnapshot().active, 'orbit');
});

test('interrupted apply is not repeated and confirms the resulting identity on foreground return', async () => {
  const operation = deferred();
  const f = fixture({ apply: () => operation.promise });
  f.session.open(true);
  await settle();
  f.session.select('layer');
  const applying = f.session.apply();
  f.session.setForeground(false);
  f.session.setForeground(true);
  f.setActive('layer');
  operation.resolve(ready('layer', 'applied'));
  await applying;
  await settle();
  assert.deepEqual(f.calls, ['reconcile', 'read', 'layer', 'read', 'reconcile', 'read']);
  assert.equal(f.session.getSnapshot().active, 'layer');
  assert.equal(f.session.getSnapshot().notice, null);
  assert.equal(f.session.getSnapshot().busy, false);
});

test('selector emits ordered radio and button semantics in two columns and at 130% text', () => {
  const state = { phase: 'ready', active: 'classic', pending: 'nebula', busy: false, notice: null };
  const entries = APP_ICON_IDS.map(id => ['../../../assets/app-icons/previews/orion_app_icon_' + id + '.png', id]);
  const light = { id: 'arctic-blue', background: '#F8F9FA', accent: '#A1121D', onAccent: '#FFFFFF',
    surface: '#FFFFFF', elevated: '#F4F6FA', text: '#141A25', textSecondary: '#465064', border: '#A8B0BD' };
  const dark = { id: 'amoled', background: '#000000', accent: '#F34358', onAccent: '#FFFFFF',
    surface: '#101010', elevated: '#181818', text: '#FFFFFF', textSecondary: '#B0B0B0', border: '#666666' };
  const custom = { ...light, id: 'custom', accent: '#FFFFF0', text: '#FFFFFF', textSecondary: '#FFFFFF' };
  const { studioContrast } = load('apps/mobile/src/features/appearance/appearanceStudioContrast.ts');
  for (const [width, fontScale, columns, theme] of [[287, 1, 1, dark], [288, 1, 2, light], [512, 1.3, 1, custom]]) {
    assert.equal(appIconColumnCount(width, fontScale), columns);
    const ui = loader({
      ...mocks, ...Object.fromEntries(entries),
      react: { useCallback: fn => fn, useState: value => [typeof value === 'function' ? value() : width, () => {}],
        useSyncExternalStore: () => state },
      'react-native': { ...mocks['react-native'], ActivityIndicator: 'Spinner', Image: 'Image', Pressable: 'Pressable',
        Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
      '@expo/vector-icons': { Ionicons: 'Icon' }, 'expo-router': { useFocusEffect() {} },
      '../../context/ThemeContext': { useOrionTheme: () => ({ theme }) },
      '../../services/responsive': { useResponsiveLayout: () => ({ fontScale }) },
    })(prefix + 'AppIconSettingsContent.tsx').AppIconSettingsContent;
    const collect = (node, predicate) => {
      if (Array.isArray(node)) return node.flatMap(child => collect(child, predicate));
      if (node?.props) return [...(predicate(node) ? [node] : []), ...collect(node.props.children, predicate)];
      return [];
    };
    const tree = ui();
    const radios = collect(tree, node => node.props.accessibilityRole === 'radio');
    assert.deepEqual(radios.map(radio => radio.props.accessibilityLabel), [
      'Orion Classic, active app icon', 'Orion Nebula', 'Orion Minimal', 'Orion Layer', 'Orion Orbit', 'Orion Infinity',
    ]);
    assert.deepEqual(radios.map(radio => radio.props.accessibilityState.checked), [false, true, false, false, false, false]);
    const [base, sizing] = radios[0].props.style({ pressed: false });
    assert.ok(base.minHeight >= 48);
    assert.equal(columns === 1, sizing.width === '100%');
    const [apply] = collect(tree, node => node.props.accessibilityRole === 'button');
    assert.equal(apply.props.accessibilityState.disabled, false);
    assert.ok(studioContrast(apply.props.children[1].props.style[1].color, theme.accent) >= 4.5);
    assert.ok(studioContrast(radios[0].props.children[1].props.style[2].color, theme.surface) >= 4.5);
    const badge = collect(tree, node => node.props.children === 'Active')[0];
    assert.ok(studioContrast(badge.props.style[1].color, theme.elevated) >= 4.5);
    assert.equal(collect(tree, node => node.props.name === 'checkmark-circle').length, 1);
    assert.equal(collect(tree, node => node.props.children === 'Active').length, 1);
  }
});
