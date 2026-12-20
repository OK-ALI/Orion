'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loader } = require('./helpers/animeModules.cjs');
const { hookHarness } = require('./helpers/playerHookHarness.cjs');

const BASE = 'apps/mobile/src/features/library/';
const shared = loader();
const types = Object.assign({}, ...['portableProfile', 'portableMyList', 'portableWatchedSync',
  'portableViewingActivity', 'portableViewingState'].map(name => shared('packages/shared/src/types/' + name + '.ts')));
const format = loader({ '@orion/shared/types': types })(BASE + 'libraryExchangeFormat.ts');

function fixture(t, availability) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1000 });
  const h = hookHarness();
  t.after(h.dispose);
  const jsx = (type, props) => ({ type, props });
  const saved = {
    movie_10: { id: 10, media_type: 'movie', title: 'Fixture One' },
    tv_20: { id: 20, media_type: 'tv', title: 'Fixture Two' },
    movie_30: { id: 30, media_type: 'movie', title: 'Fixture Three' },
  };
  const savedOrder = ['movie_10', 'tv_20', 'movie_30'];
  const forbidden = () => assert.fail('Export or dismissal touched Library data');
  const storage = {
    get(key) {
      if (key === 'saved') return JSON.stringify(saved);
      if (key === 'savedOrder') return JSON.stringify(savedOrder);
      return null;
    },
    set: forbidden,
    remove: forbidden,
  };
  const payloads = [];
  const selectionEvents = [];
  let outcomes = 0;
  const native = availability === 'missing' ? {} : {
    OrionLibraryExchange: {
      takeIncoming: async () => null,
      share: async (text, filename) => {
        payloads.push({ file: format.decodeLibraryExchangeV1(text), filename });
        outcomes++;
        return availability === 'dismissed-before-handoff' && outcomes === 1 ? null : true;
      },
    },
  };
  const profile = { ready: true, storage, session: {}, isAdmissionOpen: () => true, importLibrary: forbidden };
  const load = loader({
    react: h.react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': {
      Platform: { OS: 'android' }, NativeModules: native,
      AppState: { addEventListener: () => ({ remove() {} }) },
      DeviceEventEmitter: { addListener: () => ({ remove() {} }) },
    },
    '@orion/shared/api': { imgUrl: () => null },
    '@orion/shared/types': types,
    'expo-router': { useRouter: () => ({}) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '../../components/OrionDialog': { OrionDialog: 'OrionDialog' },
    '../../context/ThemeContext': { useOrionTheme: () => ({ theme: {}, preferences: {}, systemReducedMotion: true }) },
    '../../context/LibraryContext': { useLibrary: () => ({ saved, savedOrder, watched: {} }) },
    '../../context/NetworkContext': { useNetworkStatus: () => ({ remoteReady: false }) },
    '../account/LibraryProfileContext': { useOrionLibraryProfile: () => profile },
  });
  const request = load(BASE + 'libraryExchangeRequest.ts');
  const unsubscribe = request.subscribeLibrarySelection(event => selectionEvents.push(event));
  t.after(unsubscribe);
  h.start(load(BASE + 'LibraryExchangeDialog.tsx').LibraryExchangeDialog);
  return {
    payloads,
    selectionEvents,
    request: request.requestLibraryExchange,
    get dialog() { return h.result?.props; },
    action(label) {
      const found = h.result?.props.actions.find(candidate => candidate.label === label);
      assert.ok(found && !found.disabled, 'Expected enabled action ' + label);
      found.onPress();
    },
    async advance(ms = 0) {
      await h.settle();
      for (let elapsed = 0; elapsed < ms; elapsed += 100) {
        t.mock.timers.tick(100);
        await h.settle();
      }
    },
  };
}

function assertExport(payload, ids) {
  assert.match(payload.filename, /\.orion\.json$/);
  assert.equal(payload.file.kind, 'my-list');
  assert.deepEqual(payload.file.myList.map(item => item.mediaId), ids);
  for (const name of ['watched', 'history', 'progress', 'affinity']) assert.deepEqual(payload.file[name], []);
}

const scopes = [
  ['single', { kind: 'title', keys: ['tv_20'] }, undefined, [20], 'Share story'],
  ['selected', { kind: 'selected', keys: ['movie_30', 'movie_10'] }, undefined, [30, 10], 'Share stories'],
  ['filtered', { kind: 'menu', collection: 'my-list', filteredKeys: ['movie_10', 'movie_30'],
    filterLabel: 'Movies' }, 'Share current filters', [10, 30], 'Share stories'],
  ['all', { kind: 'menu', collection: 'my-list' }, 'Share My List', [10, 20, 30], 'Share stories'],
];
for (const [name, request, menu, ids, review] of scopes) {
  test(name + ' share calls the native bridge once with exactly the reviewed stories and no Library write', async t => {
    const f = fixture(t, 'available');
    f.request(request);
    await f.advance();
    if (menu) {
      f.action('Share stories');
      await f.advance();
      f.action(menu);
    }
    await f.advance(6500);
    assert.equal(f.dialog.title, review);
    assert.equal(f.payloads.length, 0, 'Review must precede native handoff');
    f.action('Share');
    await f.advance(200);
    assert.equal(f.payloads.length, 1);
    assertExport(f.payloads[0], ids);
    assert.deepEqual(f.selectionEvents, name === 'selected' ? ['shared'] : []);
  });
}

test('selected-title Share shows the original unavailable dialog when native registration is absent', async t => {
  const f = fixture(t, 'missing');
  f.request({ kind: 'selected', keys: ['movie_10', 'tv_20'] });
  await f.advance(6500);
  assert.equal(f.dialog.title, 'Share stories');
  f.action('Share');
  await f.advance(200);
  assert.equal(f.dialog.message, 'Library files aren’t available on this device.');
  assert.deepEqual(f.payloads, []);
  assert.deepEqual(f.selectionEvents, []);
});

test('cancel before handoff performs no native call; a null native result returns to review', async t => {
  const f = fixture(t, 'dismissed-before-handoff');
  const request = { kind: 'title', keys: ['movie_10'] };
  f.request(request);
  await f.advance(6500);
  f.action('Cancel');
  await f.advance(200);
  assert.deepEqual(f.payloads, []);
  f.request(request);
  await f.advance(6500);
  f.action('Share');
  await f.advance(200);
  assert.equal(f.dialog.title, 'Share story');
  assert.equal(f.payloads.length, 1);
  f.action('Share');
  await f.advance(200);
  assert.equal(f.payloads.length, 2);
  for (const payload of f.payloads) assertExport(payload, [10]);
  assert.deepEqual(f.selectionEvents, []);
});
