const test = require('node:test');
const assert = require('node:assert/strict');
const { findAttachedCaptureGuest } = require('../../../src/main/downloader/ownedCaptureGuest');
const streams = require('../../../src/main/downloader/streamCandidates');
const sender = { id: 1, isDestroyed: () => false };
const playerSession = {};
const mainWindow = { webContents: sender, isDestroyed: () => false };
const guest = (overrides = {}) => ({ id: 2, hostWebContents: sender, session: playerSession,
  isDestroyed: () => false, getType: () => 'webview', ...overrides });
const find = (contents, overrides = {}) => findAttachedCaptureGuest({ sender, mainWindow, playerSession, contents, ...overrides });
test('resolves an attached guest even before renderer dom-ready can expose its ID', () => {
  assert.equal(find([guest()]), 2);
});
test('does not bind an unrelated renderer sender', () => {
  assert.equal(find([guest()], { sender: { id: 7 } }), null);
});
test('does not bind a provider guest acting as IPC sender', () => {
  const provider = guest();
  assert.equal(find([provider], { sender: provider }), null);
});
for (const [label, value] of [
  ['foreign host', guest({ hostWebContents: { id: 4 } })],
  ['foreign partition', guest({ session: {} })],
  ['popout window', guest({ getType: () => 'window' })],
  ['destroyed guest', guest({ isDestroyed: () => true })],
  ['invalid guest ID', guest({ id: 0 })],
  ['throwing guest', guest({ getType: () => { throw Error('destroyed'); } })],
]) test('rejects ' + label, () => assert.equal(find([value]), null));
test('fails closed for no guest or ambiguous guests', () => {
  assert.equal(find([]), null);
  assert.equal(find([guest(), guest({ id: 3 })]), null);
});
test('does not bind after trusted sender or window destruction', () => {
  assert.equal(find([guest()], { sender: { ...sender, isDestroyed: () => true } }), null);
  assert.equal(find([guest()], { mainWindow: { ...mainWindow, isDestroyed: () => true } }), null);
});
test('hands the attached guest to the exact new episode session without reusing old candidates', () => {
  const first = streams.beginCaptureSession({ sourceId: 'vixsrc', mediaIdentity: { mediaType: 'tv', mediaId: 1396, season: 1 } });
  streams.bindWebContentsToActive(2);
  streams.addCandidate({ sessionId: first.id, webContentsId: 2, url: 'https://media.test/old.m3u8' });
  streams.endCaptureSession(first.id);
  const capture = streams.beginCaptureSession({ sourceId: 'vixsrc',
    mediaIdentity: { mediaType: 'tv', mediaId: 1396, season: 1, episode: 4 }, webContentsId: find([guest()]) });
  assert.equal(streams.captureSessionIdForWebContents(2), capture.id);
  assert.equal(streams.listCandidates({ sessionId: capture.id }).length, 0);
  const candidate = streams.addCandidate({ webContentsId: 2, url: 'https://media.test/current.m3u8' });
  const identity = { captureSessionId: capture.id, mediaType: 'tv', mediaId: 1396, season: 1, episode: 4 };
  assert.equal(streams.candidateOwnedByTransfer(streams.resolveCandidate(candidate.id), streams.resolveCaptureSession(capture.id), identity), true);
  assert.equal(streams.candidateOwnedByTransfer(streams.resolveCandidate(candidate.id), streams.resolveCaptureSession(capture.id), { ...identity, episode: 3 }), false);
  streams.endCaptureSession(first.id); // A late old release cannot remove the new binding.
  assert.equal(streams.captureSessionIdForWebContents(2), capture.id);
  streams.endCaptureSession(capture.id);
  assert.equal(streams.captureSessionIdForWebContents(2), null);
});
test('begin before attachment still uses the existing one-time attach binding', () => {
  const capture = streams.beginCaptureSession({ sourceId: 'vixsrc', mediaIdentity: { mediaType: 'movie', mediaId: 42 }, webContentsId: find([]) });
  streams.bindWebContentsToActive(2);
  assert.equal(streams.captureSessionIdForWebContents(2), capture.id);
  streams.endCaptureSession(capture.id);
});


test('the production capture IPC closes the attach-before-dom-ready race without replacing explicit IDs', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../../../src/main/downloader/ipc.js'), 'utf8');
  const start = source.indexOf('  ipcMain.handle("downloads:begin-capture"');
  const end = source.indexOf('  ipcMain.handle("downloads:end-capture"', start);
  assert.ok(start > 0 && end > start);
  let handler, scans = 0;
  const sandbox = { ipcMain: { handle: (_, fn) => { handler = fn; } },
    beginCaptureSession: streams.beginCaptureSession, findAttachedCaptureGuest,
    _getMainWindow: () => mainWindow,
    webContents: { getAllWebContents: () => { scans++; return [guest()]; } },
    session: { fromPartition: partition => { assert.equal(partition, 'persist:player'); return playerSession; } } };
  vm.runInNewContext(source.slice(start, end), sandbox);
  const initial = streams.beginCaptureSession({ sourceId: 'vixsrc', mediaIdentity: { mediaType: 'tv', mediaId: 1396, season: 1 } });
  streams.bindWebContentsToActive(2);
  streams.endCaptureSession(initial.id);
  const identity = { mediaType: 'tv', mediaId: 1396, season: 1, episode: 4 };
  const current = handler({ sender }, { mediaIdentity: identity, sourceId: 'vixsrc', webContentsId: null });
  assert.equal(streams.captureSessionIdForWebContents(2), current.id);
  assert.deepEqual(streams.resolveCaptureSession(current.id).mediaIdentity, identity);
  assert.equal(scans, 1);
  streams.endCaptureSession(current.id);
  const explicit = handler({ sender }, { mediaIdentity: identity, sourceId: 'vixsrc', webContentsId: 22 });
  assert.equal(streams.captureSessionIdForWebContents(22), explicit.id);
  assert.equal(scans, 1); // An existing ready-ID path needs no enumeration.
  streams.endCaptureSession(explicit.id);
  const foreign = handler({ sender: { id: 99 } }, { mediaIdentity: identity, sourceId: 'vixsrc', webContentsId: null });
  assert.equal(streams.captureSessionIdForWebContents(2), null);
  streams.endCaptureSession(foreign.id);
});
