'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const file = path.resolve(__dirname, '../src/features/account/portableProfileCloudTransactionCoordinator.ts');
const prior = require.extensions['.ts'];
require.extensions['.ts'] = (m, filename) => m._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename }).outputText, filename);
let queue;
try { queue = require(file); } finally { if (prior) require.extensions['.ts'] = prior; else delete require.extensions['.ts']; }
const { runPortableProfileCloudTransaction: run, runExclusivePortableProfileCloudTransition: exclusive, isPortableProfileCloudTransitionReserved: reserved, PORTABLE_PROFILE_TRANSITION_RESERVED: blocked } = queue;
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const tick = () => new Promise(resolve => setImmediate(resolve));

test('ordinary transactions serialize through complete async verification and preserve results', async () => {
  const gate = deferred(), events = [];
  const a = run('ordinary', async () => { events.push('read'); await gate.promise; events.push('verify'); return 21; });
  const b = run('ordinary', () => { events.push('next'); return 22; });
  await tick(); assert.deepEqual(events, ['read']);
  gate.resolve(); assert.deepEqual(await Promise.all([a, b]), [21, 22]);
  assert.deepEqual(events, ['read', 'verify', 'next']);
});

test('reservation is synchronous, drains all prior work, excludes later work and releases after completion', async () => {
  const firstGate = deferred(), transitionGate = deferred(), events = [];
  const a = run('drain', async () => { events.push('auto-start'); await firstGate.promise; events.push('auto-verified'); });
  const b = run('drain', () => events.push('manual-verified'));
  const c = exclusive('drain', async () => { events.push('transition-start'); await transitionGate.promise; events.push('transition-complete'); return 'saved'; });
  assert.equal(reserved('drain'), true);
  let laterRan = false;
  await assert.rejects(run('drain', () => { laterRan = true; }), { message: blocked });
  await assert.rejects(exclusive('drain', () => { laterRan = true; }), { message: blocked });
  await tick(); assert.deepEqual(events, ['auto-start']);
  firstGate.resolve(); await Promise.all([a, b]); await tick();
  assert.deepEqual(events, ['auto-start', 'auto-verified', 'manual-verified', 'transition-start']);
  assert.equal(reserved('drain'), true); assert.equal(laterRan, false);
  transitionGate.resolve(); assert.equal(await c, 'saved'); assert.equal(reserved('drain'), false);
  await run('drain', () => events.push('fresh-sync'));
  assert.deepEqual(events, ['auto-start', 'auto-verified', 'manual-verified', 'transition-start', 'transition-complete', 'fresh-sync']);
  assert.equal(laterRan, false);
});

test('different account namespaces remain independent', async () => {
  const gate = deferred(); const a = exclusive('isolated-A', () => gate.promise);
  assert.equal(reserved('isolated-A'), true); assert.equal(reserved('isolated-B'), false);
  assert.equal(await run('isolated-B', () => 7), 7);
  assert.equal(await exclusive('isolated-B', () => 8), 8);
  gate.resolve(); await a; assert.equal(reserved('isolated-A'), false);
});

test('previous rejection does not poison the transition or later sync', async () => {
  const a = run('reject-prior', () => { throw Error('synthetic prior failure'); });
  const b = exclusive('reject-prior', () => 'drained');
  await assert.rejects(a, /synthetic prior failure/); assert.equal(await b, 'drained');
  assert.equal(await run('reject-prior', () => 'next'), 'next');
});

test('transition rejection always releases reservation without replaying denied work', async () => {
  const gate = deferred(); let count = 0;
  const a = exclusive('reject-transition', () => gate.promise);
  await assert.rejects(run('reject-transition', () => ++count), { message: blocked });
  gate.reject(Error('synthetic preservation fault')); await assert.rejects(a, /synthetic preservation fault/);
  assert.equal(reserved('reject-transition'), false);
  await run('reject-transition', () => ++count); assert.equal(count, 1);
});

test('normalization cannot bypass reservation; empty profile and invalid callback fail closed', async () => {
  const gate = deferred(); const a = exclusive('  normalized  ', () => gate.promise);
  assert.equal(reserved('normalized'), true);
  await assert.rejects(run('normalized', () => 'never'), { message: blocked });
  await assert.rejects(exclusive(' ', () => 'never'), /profile ID/);
  await assert.rejects(exclusive('normalized', null), /callback/);
  gate.resolve(); await a; assert.equal(reserved(' normalized '), false);
});

test('rejected ordinary operation releases the original FIFO for future work', async () => {
  const a = run('ordinary-failure', async () => { throw Error('fault'); });
  const b = run('ordinary-failure', () => 'continued');
  await assert.rejects(a, /fault/); assert.equal(await b, 'continued');
});

const controls = [
  ['MyListEnrollmentPreflight', 'MyList', ['inspectEnrollment', 'confirmEnrollment', 'confirmRestore']],
  ['WatchedSyncControl', 'Watched', ['checkEnrollment', 'confirmEnrollment']],
  ['ViewingActivitySyncControl', 'ViewingActivity', ['checkEnrollment', 'confirmResolution']],
];
function source(name) { return fs.readFileSync(path.resolve(__dirname, `../src/features/settings/${name}.tsx`), 'utf8').replace(/\r\n/g, '\n'); }
for (const [component, domain, handlers] of controls) {
  for (const handler of handlers) test(`${component}.${handler} encloses cloud access and checkpoint in the common transaction, with fresh lifetime and checkpoint guards`, () => {
    const raw = source(component);
    const start = raw.indexOf(`const ${handler} = async () => {`);
    assert.ok(start >= 0);
    const end = raw.indexOf('\n  };', start); assert.ok(end > start);
    const text = raw.slice(start, end);
    const entry = text.indexOf('await runPortableProfileCloudTransaction(profileId, async () => {');
    const lifetime = text.indexOf('if (!canProceed()) return;', entry);
    const fresh = text.indexOf(`load${domain}SyncCheckpointV1(profileId)`, entry);
    const cloud = text.indexOf('new GoogleDriveCloudProfileStore', entry);
    const checkpoint = text.indexOf(`save${domain}SyncCheckpointV1`, entry);
    const close = text.lastIndexOf('      });\n    } catch');
    assert.ok(entry >= 0 && entry < lifetime && lifetime < fresh && fresh < cloud && cloud < checkpoint && checkpoint < close);
    assert.match(text, /const operationEpoch = epochRef\.current/);
    assert.match(text, /const canProceed = \(\) => activeRef\.current && epochRef\.current === operationEpoch && admissionOpen\(\)/);
    assert.match(raw, /useLayoutEffect\(\(\) => \{[\s\S]*activeRef\.current = false;[\s\S]*epochRef\.current \+= 1/);
    assert.match(text, /finally[\s\S]*Ref\.current = false/);
  });
}

test('Watched and Viewing Activity first enrollment protect local application even if an async write has already begun', () => {
  assert.match(source('WatchedSyncControl'), /applyLocalPreview: \(next\) => \{\s*if \(!canProceed\(\)\) throw new Error\('ORION_ENROLLMENT_CONTEXT_CHANGED'\)/);
  assert.match(source('ViewingActivitySyncControl'), /applyLocalState: \(next\) => \{\s*if \(!canProceed\(\)\) throw new Error\('ORION_ENROLLMENT_CONTEXT_CHANGED'\)/);
});
