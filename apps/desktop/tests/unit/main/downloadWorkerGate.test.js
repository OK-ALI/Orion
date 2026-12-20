const test = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const { createDownloadWorkerGate } = require('../../../src/main/downloader/downloadWorkerGate');
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
test('one task shares its pending start result', async () => {
  const gate = createDownloadWorkerGate(), done = deferred(); let starts = 0;
  const first = gate.resume('a', () => { starts++; return done.promise; });
  const next = gate.resume('a', () => { starts++; });
  assert.equal(first, next); await tick(); assert.equal(starts, 1); done.resolve({ ok: true });
  assert.deepEqual(await next, { ok: true });
});
test('different task starts remain independent', async () => {
  const gate = createDownloadWorkerGate(), done = deferred();
  const first = gate.resume('a', () => done.promise);
  assert.equal(await gate.resume('b', () => 'b'), 'b'); done.resolve('a'); assert.equal(await first, 'a');
});
test('a settled start can be retried', async () => {
  const gate = createDownloadWorkerGate();
  assert.equal(await gate.resume('a', () => 1), 1); assert.equal(await gate.resume('a', () => 2), 2);
});
test('a failed start releases only its own pending operation', async () => {
  const gate = createDownloadWorkerGate();
  await assert.rejects(gate.resume('a', () => { throw Error('fixture failure'); }), /fixture failure/);
  assert.equal(await gate.resume('a', () => 'retry'), 'retry');
});
test('Resume waits for close, including already queued old close handlers', async () => {
  const gate = createDownloadWorkerGate(), proc = new EventEmitter(), order = [];
  proc.once('close', () => order.push('old cleanup'));
  gate.pause('a', proc);
  const resumed = gate.resume('a', async () => { await gate.waitForStop('a'); order.push('new start'); });
  await tick(); assert.deepEqual(order, []); proc.emit('close'); await resumed;
  assert.deepEqual(order, ['old cleanup', 'new start']);
});
test('repeated Pause does not add repeated close listeners', async () => {
  const gate = createDownloadWorkerGate(), proc = new EventEmitter();
  gate.pause('a', proc); gate.pause('a', proc); assert.equal(proc.listenerCount('close'), 1);
  proc.emit('close'); await gate.waitForStop('a');
});
test('a worker that does not close gives a bounded error and does not permit a new start', async () => {
  const gate = createDownloadWorkerGate({ stopTimeoutMs: 20 }), proc = new EventEmitter(); let starts = 0;
  gate.pause('a', proc);
  await assert.rejects(gate.resume('a', async () => { await gate.waitForStop('a'); starts++; }), /still closing/);
  assert.equal(starts, 0); proc.emit('close');
  await gate.resume('a', async () => { await gate.waitForStop('a'); starts++; }); assert.equal(starts, 1);
});
test('Pause during preparation cancels that start intent', async () => {
  const gate = createDownloadWorkerGate(), done = deferred(); let cancelled;
  const resumed = gate.resume('a', async isCancelled => { await done.promise; cancelled = isCancelled(); });
  await tick(); gate.pause('a'); done.resolve(); await resumed; assert.equal(cancelled, true);
});
test('cancelling one task does not cancel another task', async () => {
  const gate = createDownloadWorkerGate(), done = deferred(); let a, b;
  const first = gate.resume('a', async isCancelled => { await done.promise; a = isCancelled(); });
  const second = gate.resume('b', async isCancelled => { await done.promise; b = isCancelled(); });
  gate.pause('a'); done.resolve(); await Promise.all([first, second]);
  assert.equal(a, true); assert.equal(b, false);
});
test('closed old worker cannot release a newer stop for the same task', async () => {
  const gate = createDownloadWorkerGate({ stopTimeoutMs: 20 }), old = new EventEmitter(), current = new EventEmitter();
  gate.pause('a', old); gate.pause('a', current); old.emit('close');
  await assert.rejects(gate.waitForStop('a'), /still closing/); current.emit('close'); await gate.waitForStop('a');
});
