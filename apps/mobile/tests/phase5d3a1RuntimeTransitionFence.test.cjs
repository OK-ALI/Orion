'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const prior = require.extensions['.ts'];
require.extensions['.ts'] = (m, filename) => m._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText,
  filename,
);
let fence, cloud;
try {
  fence = require('../src/features/library/libraryRuntimeTransitionCoordinator.ts');
  cloud = require('../src/features/account/portableProfileCloudTransactionCoordinator.ts');
} finally {
  if (prior) require.extensions['.ts'] = prior;
  else delete require.extensions['.ts'];
}

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

const {
  beginLibraryRuntimeTransitionFenceV1: begin,
  assertLibraryWriteAllowedV1: assertWritable,
  canWriteLibraryV1: canWrite,
  deferLibraryWriteUntilTransitionReleasedV1: defer,
  getLibraryRuntimeTransitionSnapshotV1: snapshot,
  isLibraryRuntimeTransitionActiveV1: active,
  subscribeLibraryRuntimeTransitionsV1: subscribe,
} = fence;
const {
  runPortableProfileCloudTransaction: run,
  runExclusivePortableProfileCloudTransition: exclusive,
  isPortableProfileCloudTransitionReserved: reserved,
  PORTABLE_PROFILE_TRANSITION_RESERVED: blocked,
} = cloud;

function op(label) { return `fence-${label}-operation`; }

test('profile and independent-local scopes are fenced atomically and released', () => {
  assert.equal(canWrite('account-A'), true);
  assert.equal(canWrite(null), true);
  const lease = begin(['account-A', null], op('atomic'));
  assert.equal(active('account-A'), true);
  assert.equal(active(null), true);
  assert.equal(active('account-B'), false);
  assert.equal(canWrite('account-A'), false);
  assert.equal(canWrite(null), false);
  assert.equal(canWrite('account-B'), true);
  assert.throws(() => assertWritable('account-A'), { message: 'LIBRARY_RUNTIME_TRANSITION_BUSY' });
  assert.throws(() => begin(['account-A'], op('overlap')), { message: 'LIBRARY_RUNTIME_TRANSITION_BUSY' });
  lease.assertHeld();
  lease.release();
  lease.release();
  assert.equal(canWrite('account-A'), true);
  assert.equal(canWrite(null), true);
  assert.equal(snapshot().transitions.length, 0);
  assert.throws(() => lease.assertHeld(), { message: 'LIBRARY_RUNTIME_TRANSITION_FENCE_LOST' });
});

test('invalid transition phases fail before acquiring any scope', () => {
  assert.throws(() => begin(['account-A'], op('invalid-phase'), 'invalid'), { message: 'LIBRARY_RUNTIME_TRANSITION_INVALID_PHASE' });
  assert.equal(canWrite('account-A'), true);
});

test('a failing subscriber cannot strand a newly acquired writer fence', () => {
  const unsubscribe = subscribe(() => { throw new Error('synthetic listener failure'); });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const lease = begin(['account-A'], op('listener-failure'));
    assert.equal(canWrite('account-A'), false);
    lease.release();
    assert.equal(canWrite('account-A'), true);
  } finally {
    console.warn = originalWarn;
    unsubscribe();
  }
});

test('disjoint account-only scopes can transition independently', () => {
  const a = begin(['account-A'], op('A'));
  const b = begin(['account-B'], op('B'));
  assert.equal(active('account-A'), true);
  assert.equal(active('account-B'), true);
  assert.equal(canWrite(null), true);
  a.release();
  assert.equal(canWrite('account-A'), true);
  assert.equal(canWrite('account-B'), false);
  b.release();
});

test('Cloud transactions reject a profile whose local writer fence is already active', async () => {
  const lease = begin(['account-A'], op('cloud-admission'));
  await assert.rejects(run('account-A', () => 'must-not-run'), { message: blocked });
  assert.equal(await run('account-B', () => 'separate-profile'), 'separate-profile');
  lease.release();
  assert.equal(await run('account-A', () => 'after-release'), 'after-release');
});

test('completion versions advance per fenced scope even if a transition is very short', () => {
  const beforeA = fence.getLibraryRuntimeTransitionCompletionVersionV1('account-A');
  const beforeLocal = fence.getLibraryRuntimeTransitionCompletionVersionV1(null);
  const beforeB = fence.getLibraryRuntimeTransitionCompletionVersionV1('account-B');
  const lease = begin(['account-A', null], op('completion-version'));
  lease.release();
  assert.equal(fence.getLibraryRuntimeTransitionCompletionVersionV1('account-A'), beforeA + 1);
  assert.equal(fence.getLibraryRuntimeTransitionCompletionVersionV1(null), beforeLocal + 1);
  assert.equal(fence.getLibraryRuntimeTransitionCompletionVersionV1('account-B'), beforeB);
});

test('phase updates publish immutable snapshots and subscribers can unsubscribe', () => {
  const observed = [];
  const unsubscribe = subscribe(() => observed.push(snapshot()));
  const lease = begin(['account-A'], op('phase'));
  lease.setPhase('recovering');
  lease.setPhase('reconciling');
  assert.deepEqual(observed.map(s => s.transitions[0].phase), ['transitioning', 'recovering', 'reconciling']);
  assert.ok(Object.isFrozen(snapshot()));
  assert.ok(Object.isFrozen(snapshot().transitions));
  unsubscribe();
  lease.release();
  assert.equal(observed.length, 3);
});

test('deferred playback writes run in arrival order after the matching fence releases', () => {
  const events = [];
  const lease = begin(['account-A'], op('deferred'));
  assert.equal(defer('account-A', () => events.push('first')), true);
  assert.equal(defer('account-A', () => events.push('second')), true);
  assert.equal(defer('account-B', () => events.push('not-deferred')), false);
  assert.deepEqual(events, []);
  lease.release();
  assert.deepEqual(events, ['first', 'second']);
});

test('transition can flush deferred playback while still holding the writer fence', () => {
  const events = [];
  const lease = begin(['account-A'], op('flush-held'));
  defer('account-A', () => events.push('persisted-before-late-change-check'));
  lease.flushDeferredWrites();
  assert.deepEqual(events, ['persisted-before-late-change-check']);
  assert.equal(canWrite('account-A'), false, 'flush must not release the writer fence');
  lease.assertHeld();
  lease.release();
});

test('deferred callback failure does not retain the fence or prevent later callbacks', () => {
  const events = [];
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const lease = begin(['account-A'], op('deferred-failure'));
    defer('account-A', () => { throw new Error('synthetic playback persistence failure'); });
    defer('account-A', () => events.push('continued'));
    lease.release();
    assert.deepEqual(events, ['continued']);
    assert.equal(canWrite('account-A'), true);
  } finally { console.warn = originalWarn; }
});

test('release flushes playback before any subscriber can write or acquire the same scope', () => {
  const events = [];
  const lease = begin(['account-A'], op('publish-after-flush'));
  const stop = subscribe(() => {
    if (!active('account-A')) {
      assertWritable('account-A');
      events.push('released');
    }
  });
  try {
    defer('account-A', () => {
      events.push(canWrite('account-A') ? 'replayed-after-release' : 'replayed-under-fence');
      assert.equal(defer('account-A', () => events.push('reentrant-replay')), true);
    });
    lease.release();
    assert.deepEqual(events, ['replayed-under-fence', 'reentrant-replay', 'released']);
  } finally { stop(); lease.release(); }
});

test('explicit deferred flush reports a failure and still tries each remaining write', () => {
  const events = [];
  const lease = begin(['account-A'], op('report-deferred-error'));
  const originalWarn = console.warn;
  console.warn = (...args) => events.push(args);
  try {
    defer('account-A', () => { throw new Error('fixture-private-storage-value'); });
    defer('account-A', () => events.push('next-write'));
    assert.equal(lease.flushDeferredWrites(), false);
    assert.deepEqual(events, [['[OrionLibraryTransition] deferred library write failed'], 'next-write']);
    assert.equal(canWrite('account-A'), false);
  } finally { console.warn = originalWarn; lease.release(); }
});

test('exclusive Cloud transition drains existing work before acquiring the local writer fence', async () => {
  const gate = deferred();
  const events = [];
  const first = run('fence-drain-A', async () => {
    events.push('cloud-start');
    await gate.promise;
    events.push('cloud-finished');
  });
  const transition = exclusive('fence-drain-A', async lease => {
    events.push('transition-start');
    assert.equal(lease.operationId.length > 0, true);
    lease.assertHeld();
    assert.equal(active('fence-drain-A'), true);
    assert.equal(active(null), true);
    assert.throws(() => assertWritable('fence-drain-A'), { message: 'LIBRARY_RUNTIME_TRANSITION_BUSY' });
    await assert.rejects(run('fence-drain-A', () => events.push('blocked-sync')), { message: blocked });
    assert.equal(await run('fence-drain-B', () => 'independent'), 'independent');
    events.push('transition-finished');
    return 'done';
  }, ['fence-drain-A', null]);
  assert.equal(reserved('fence-drain-A'), true);
  assert.equal(canWrite('fence-drain-A'), true, 'writer fence must wait until previously admitted Cloud work drains');
  await tick();
  assert.deepEqual(events, ['cloud-start']);
  gate.resolve();
  await first;
  assert.equal(await transition, 'done');
  assert.deepEqual(events, ['cloud-start', 'cloud-finished', 'transition-start', 'transition-finished']);
  assert.equal(canWrite('fence-drain-A'), true);
  assert.equal(canWrite(null), true);
  assert.equal(reserved('fence-drain-A'), false);
});

test('exclusive transition failure releases both Cloud reservation and local writer fence', async () => {
  await assert.rejects(exclusive('fence-error-A', async () => {
    assert.equal(active('fence-error-A'), true);
    throw new Error('synthetic transition failure');
  }, ['fence-error-A', null]), /synthetic transition failure/);
  assert.equal(active('fence-error-A'), false);
  assert.equal(active(null), false);
  assert.equal(reserved('fence-error-A'), false);
  assert.equal(await run('fence-error-A', () => 'next-sync'), 'next-sync');
});

test('LibraryContext guards every ordinary mutation and defers playback persistence', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/context/LibraryContext.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const guarded = [
    ['toggleSave', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['replaceMyListFromSync', 'assertLibraryWriteAllowedV1(profileId);'],
    ['replaceWatchedFromSync', 'assertLibraryWriteAllowedV1(profileId);'],
    ['replaceViewingActivityFromSync', 'assertLibraryWriteAllowedV1(profileId);'],
    ['markWatched', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['markUnwatched', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['reconcileSeriesWatched', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['markSeasonWatched', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['markSeasonUnwatched', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['clearHistory', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['removeHistoryEntry', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['removeProgress', 'if (!canWriteLibraryV1(profileId)) return;'],
    ['markProgressWatched', 'if (!canWriteLibraryV1(profileId)) return;'],
  ];
  for (const [name, guard] of guarded) {
    const start = source.indexOf(`const ${name} = useCallback(`);
    assert.ok(start >= 0, `${name} callback exists`);
    const next = source.indexOf('\n  const ', start + 1);
    const body = source.slice(start, next < 0 ? source.length : next);
    assert.ok(body.indexOf(guard) >= 0, `${name} must enforce the runtime write fence`);
  }
  assert.match(source, /useSyncExternalStore\(/);
  assert.match(source, /transitionCompletionVersionRef/);
  assert.match(source, /transitionCompletionVersion === previousVersion/);
  assert.match(source, /setSavedOrder\(nextSavedOrder\)/);
  assert.match(source, /setProgress\(nextProgress\)/);
  const playback = source.slice(source.indexOf('const recordPlayback = useCallback('), source.indexOf('\n  const getPlaybackSourcePreference'));
  assert.match(playback, /deferLibraryWriteUntilTransitionReleasedV1\(profileId/);
  assert.match(playback, /watchedRef\.current = safeParse\(storage\.get\(STORAGE_KEYS\.WATCHED\)/);
  assert.match(playback, /historyRef\.current = safeParse\(storage\.get\(STORAGE_KEYS\.HISTORY\)/);
  assert.match(playback, /progressRef\.current = safeParse\(storage\.get\(STORAGE_KEYS\.PROGRESS\)/);
  assert.match(playback, /persistPlayback\(input\)/);
  assert.match(playback, /if \(!canAdmit\(\) && !canPersistRetiringPlayback\(\)\) return;/);
  const metadata = source.slice(source.indexOf('const enrichPlaybackMetadata = useCallback('), source.indexOf('\n  // Browsing surfaces'));
  assert.match(metadata, /if \(!canWriteLibraryV1\(profileId\)\) return;/);
});

test('application supplies the active profile scope and renders the blocking transition overlay', () => {
  const layout = fs.readFileSync(path.resolve(__dirname, '../app/_layout.tsx'), 'utf8');
  const account = fs.readFileSync(path.resolve(__dirname, '../src/context/AccountContext.tsx'), 'utf8');
  const signout = fs.readFileSync(path.resolve(__dirname, '../src/features/library/librarySignOutPreparation.ts'), 'utf8');
  assert.match(layout, /<LibraryProvider[^>]*profileId=\{libraryProfile\.profileId\}/);
  assert.match(layout, /libraryRuntimeTransitionOverlay/);
  assert.match(layout, /<LibraryRuntimeTransitionOverlay recoveryStage=\{libraryProfile.recoveryStage\}/);
  assert.match(layout, /onContinue=\{libraryProfile.acknowledgeRecoveryComplete\}/);
  assert.match(layout, /libraryProfile.recoveryStage === 'complete'/);
  const overlay = fs.readFileSync(path.resolve(__dirname, '../src/features/library/libraryRuntimeTransitionOverlay.tsx'), 'utf8');
  assert.match(overlay, /BackHandler\.addEventListener\('hardwareBackPress',\s*\(\) => checking === true \|\| !!recoveryStage \|\| isLibraryRuntimeTransitionActiveV1\(\)\)/);
  assert.match(overlay, /return \(\) => back\.remove\(\)/);
  assert.match(signout, /Some recent playback activity could not be saved/);
  assert.match(account, /isLibraryRuntimeTransitionActiveV1\(expectedProfileId\)/);
  assert.match(signout, /lease\.flushDeferredWrites\(\)/);
  assert.match(signout, /\}, \[ops\.profileId, null\], \(result, playbackSaved\) =>/);
});


// Remediation A: exercise the shared test-only external-store implementation
// and the real LibraryProvider's release/rehydration path.
test('shared hook harness tracks external-store changes, skips equal snapshots and unsubscribes', async () => {
  const { hookHarness } = require('./helpers/playerHookHarness.cjs');
  const h = hookHarness();
  let value = 0, renders = 0;
  const listeners = new Set();
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const getSnapshot = () => value;
  try {
    h.start(() => { renders++; return h.react.useSyncExternalStore(subscribe, getSnapshot); });
    assert.equal(h.result, 0); assert.equal(listeners.size, 1);
    for (const fn of listeners) fn(); await h.settle(); assert.equal(renders, 1);
    value = 7; for (const fn of listeners) fn(); await h.settle();
    assert.equal(h.result, 7); assert.equal(renders, 2);
  } finally { h.dispose(); }
  assert.equal(listeners.size, 0);
});

test('external-store harness catches the render-subscribe gap and cleans up replaced subscriptions', async () => {
  const { hookHarness } = require('./helpers/playerHookHarness.cjs');
  const h = hookHarness();
  let value = 1, unsubscribed = 0;
  const subscribeA = () => { value = 2; return () => { unsubscribed++; }; };
  const subscribeB = () => () => { unsubscribed++; };
  try {
    h.start(sub => h.react.useSyncExternalStore(sub, () => value), subscribeA);
    await h.settle(); assert.equal(h.result, 2);
    value = 3; h.update(subscribeB); assert.equal(h.result, 3); assert.equal(unsubscribed, 1);
  } finally { h.dispose(); }
  assert.equal(unsubscribed, 2);
});

test('real LibraryProvider stays fenced and reloads all five durable collections after release', async () => {
  const { libraryFixture } = require('./helpers/sourceContinuityHarness.cjs');
  const f = libraryFixture();
  const runtime = f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');
  const lease = runtime.beginLibraryRuntimeTransitionFenceV1([null], 'harness-rehydrate');
  const saved = { movie_77: { id: 77, media_type: 'movie', title: 'Synthetic' } };
  const order = ['movie_77']; const watched = { movie_77: { id: 77 } };
  const history = [{ id: 77, title: 'Synthetic' }]; const progress = { movie_77: { currentTime: 5 } };
  try {
    f.library.toggleSave({ id: 99, media_type: 'movie', title: 'Blocked' });
    assert.equal(f.storage.get('saved'), null);
    assert.throws(() => f.library.replaceWatchedFromSync(watched), /LIBRARY_RUNTIME_TRANSITION_BUSY/);
    for (const [key, value] of Object.entries({ saved, savedOrder: order, watched, history, progress })) {
      f.storage.set(key, JSON.stringify(value));
    }
    await f.harness.settle(); assert.deepEqual(f.library.saved, {});
    lease.release(); await f.harness.settle();
    assert.deepEqual(f.library.saved, saved); assert.deepEqual(f.library.savedOrder, order);
    assert.deepEqual(f.library.watched, watched); assert.deepEqual(f.library.history, history);
    assert.deepEqual(f.library.progress, progress);
  } finally { lease.release(); f.harness.dispose(); }
});

test('metadata requested before a completed transition cannot overwrite the replacement library', async () => {
  const { libraryFixture, memoryStorage } = require('./helpers/sourceContinuityHarness.cjs');
  const storage = memoryStorage();
  const network = deferred();
  const old = { id: 77, title: 'Old local title', currentTime: 5, duration: 90 };
  storage.set('progress', JSON.stringify({ movie_77: old }));
  const f = libraryFixture(storage, () => network.promise);
  const runtime = f.load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');
  const pending = f.library.enrichPlaybackMetadata('movie_77');
  const lease = runtime.beginLibraryRuntimeTransitionFenceV1([null], 'metadata-before-reconcile');
  const replacement = JSON.stringify({ movie_77: { ...old, title: 'Verified replacement', currentTime: 68 } });
  try {
    storage.set('progress', replacement);
    lease.release();
    await f.harness.settle();
    network.resolve({ title: 'Stale response', poster_path: '/synthetic.jpg' });
    await pending;
    assert.equal(storage.get('progress'), replacement);
  } finally { lease.release(); f.harness.dispose(); }
});

test('transition overlay consumes simulated hardware Back only while a fence is active', async () => {
  const { hookHarness } = require('./helpers/playerHookHarness.cjs');
  const { loader } = require('./helpers/animeModules.cjs');
  const h = hookHarness(), jsx = (type, props) => ({ type, props });
  let back;
  const load = loader({
    react: h.react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': {
      BackHandler: { addEventListener(event, callback) {
        assert.equal(event, 'hardwareBackPress'); back = callback;
        return { remove() { back = undefined; } };
      } },
      ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View',
      StyleSheet: { create: styles => styles, absoluteFill: {} },
    },
    '../../context/ThemeContext': { useOrionTheme: () => ({ theme: {} }) },
  });
  const runtime = load('apps/mobile/src/features/library/libraryRuntimeTransitionCoordinator.ts');
  const component = load('apps/mobile/src/features/library/libraryRuntimeTransitionOverlay.tsx').LibraryRuntimeTransitionOverlay;
  h.start(component);
  assert.equal(back, undefined);
  const lease = runtime.beginLibraryRuntimeTransitionFenceV1(['fixture'], 'overlay-back-fixture');
  try {
    await h.settle();
    assert.equal(back(), true);
    assert.equal(h.result.props.pointerEvents, 'auto');
    const registeredBack = back;
    lease.release();
    assert.equal(registeredBack(), false);
    await h.settle();
    assert.equal(back, undefined);
    assert.equal(h.result, null);
    let acknowledgements=0;
    h.update({ recoveryStage:'verifying', onContinue:()=>acknowledgements++ });
    await h.settle();
    assert.equal(back(),true);
    assert.match(JSON.stringify(h.result),/Verifying your Library/);
    const verifyingChildren=h.result.props.children.props.children;
    const progress=verifyingChildren.at(-1).props.children;
    assert.equal(progress[0].type,'ActivityIndicator');
    assert.equal(progress[0].props.accessibilityValue,undefined);
    assert.equal(progress[1].props.children,'Verifying your Library…');
    assert.doesNotMatch(JSON.stringify(progress),/Continue to Orion|\d+%/);
    h.update({ recoveryStage:'complete', onContinue:()=>acknowledgements++ });
    await h.settle();
    const complete=h.result.props.children.props.children;
    assert.match(JSON.stringify(complete),/Your Library is ready/);
    const action=complete.at(-1).props.children.find(node=>node.type==='Pressable');
    action.props.onPress();
    assert.equal(acknowledgements,1);
  } finally { lease.release(); h.dispose(); }
});


test('final release reports earlier and final replay failures without leaving scopes fenced', () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const lease = begin(['sticky-replay'], op('sticky-replay'));
  try {
    defer('sticky-replay', () => { throw Error('synthetic earlier failure'); });
    assert.equal(lease.flushDeferredWrites(), false);
    defer('sticky-replay', () => {});
    assert.equal(lease.flushDeferredWrites(), false, 'later success cannot erase failure');
    assert.equal(lease.release(), false);
    assert.equal(lease.release(), false);
    assert.equal(canWrite('sticky-replay'), true);
  } finally { lease.release(); console.warn = originalWarn; }
});

test('multi-account transition reserves and drains every affected Cloud queue before fencing', async () => {
  const gate = deferred(), entered = deferred(), events = [];
  const existing = run('secondary-scope', async () => {
    events.push('secondary-start'); await gate.promise; events.push('secondary-finish');
  });
  const transition = exclusive('primary-scope', async lease => {
    events.push('transition'); lease.assertHeld();
    assert.equal(canWrite('secondary-scope'), false);
    assert.equal(canWrite('primary-scope'), false);
    entered.resolve();
    return 'done';
  }, ['primary-scope', 'secondary-scope']);
  try {
    assert.equal(reserved('secondary-scope'), true);
    await assert.rejects(run('secondary-scope', () => assert.fail('secondary admission')), { message: blocked });
    await tick(); assert.deepEqual(events, ['secondary-start']);
    assert.equal(canWrite('secondary-scope'), true);
  } finally { gate.resolve(); }
  await existing; await entered.promise;
  assert.equal(await transition, 'done');
  assert.deepEqual(events, ['secondary-start', 'secondary-finish', 'transition']);
  assert.equal(reserved('secondary-scope'), false);
  assert.equal(await run('secondary-scope', () => 'resumed'), 'resumed');
});

test('completion receives a final replay failure queued after an explicit successful flush', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const result = await exclusive('final-replay', lease => {
      assert.equal(lease.flushDeferredWrites(), true);
      queueMicrotask(() => defer('final-replay', () => { throw Error('synthetic final failure'); }));
      return 'irreversible-action-completed';
    }, ['final-replay'], (result, saved) => {
      assert.equal(reserved('final-replay'), true, 'Cloud admission stays closed through result mapping');
      assert.equal(canWrite('final-replay'), true);
      return { result, saved };
    });
    assert.deepEqual(result, { result: 'irreversible-action-completed', saved: false });
    assert.equal(reserved('final-replay'), false);
  } finally { console.warn = originalWarn; }
});
