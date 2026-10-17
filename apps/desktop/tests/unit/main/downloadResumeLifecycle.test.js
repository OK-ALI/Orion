const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const crypto = require('node:crypto');
const moduleRoot = path.join(__dirname, '../../../src/main/downloader');
function load(name, mocks) {
  const file = path.join(moduleRoot, name), req = createRequire(file), module = { exports: {} };
  vm.runInNewContext('(function(require,module,exports,__filename,__dirname){' + fs.readFileSync(file, 'utf8') + '\n})', {
    Buffer, URL, console, process, setTimeout, clearTimeout, setInterval, clearInterval,
  }, { filename: file })(key => Object.hasOwn(mocks, key) ? mocks[key] : req(key), module, module.exports, file, moduleRoot);
  return module.exports;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const readyTools = () => ({ exists: true, ytDlp: { path: 'fixture-yt-dlp.exe' }, ffmpeg: { path: 'fixture-ffmpeg.exe' } });
function fixture(t, { cookies = async () => false, toolStatus = async () => readyTools(), closeOnPause = true, dash = false, proxyFailure = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orion-download-resume-test-'));
  const id = crypto.randomUUID();
  const initial = { id, name: 'Recovery fixture', outputStem: 'Recovery fixture', status: 'paused', progress: 31,
    lastMessage: 'Paused', m3u8Url: 'https://fixture.invalid/index.m3u8', sourceKind: dash ? 'dash' : 'hls', strategy: dash ? 'direct-captured-context' : 'electron-session-proxy',
    downloadPath: directory, m3u8Context: { referrer: 'https://fixture.invalid/' }, fragmentConcurrency: 1 };
  fs.writeFileSync(path.join(directory, 'downloads.json'), JSON.stringify([initial]));
  const handlers = new Map(), processes = [], proxies = [], events = [];
  const electron = { app: { getPath: () => directory }, ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    shell: {}, webContents: {}, session: {} };
  const store = load('store.js', { electron });
  const runner = load('processRunner.js', { '../subtitles/ipc': { resolveSubtitleAsset: () => { throw Error('not used'); } } });
  let context;
  const ipc = load('ipc.js', {
    electron, '../ipc/filesystemIpc': { register() {} }, './store': store,
    child_process: { spawn: (file, args) => {
      const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), closed: false, args });
      proc.on('close', () => { proc.closed = true; }); processes.push(proc); return proc;
    } },
    './processRunner': { ...runner, killProcessTree: proc => { if (closeOnPause) setTimeout(() => proc.emit('close', 1), 20); },
      trackProcess: (ctx, ...args) => { context = ctx; runner.trackProcess(ctx, ...args); } },
    './tools': { configure() {}, getStatus: toolStatus },
    './hlsProxy': { buildSafeTransferHeaders: () => [], getPlayerUserAgent: () => '', createHlsProxy: async (url, requestContext) => {
      const proxy = { url: 'http://127.0.0.1:1/index.m3u8', sourceUrl: url, requestContext, closed: false };
      proxy.close = () => { proxy.closed = true; }; proxies.push(proxy); return proxy;
    } },
    './dashProxy': { createDashProxy: async (url, requestContext) => { if (proxyFailure) throw Error('Controlled session failure'); const proxy = {url:'http://127.0.0.1:1/manifest.mpd',sourceUrl:url,requestContext,closed:false}; proxy.close=()=>{proxy.closed=true;}; proxies.push(proxy);return proxy; } },
    './requestContext': { exportSessionCookies: cookies },
    './preflight': { preflightCandidate: () => { throw Error('Resume must not acquire a new source'); } },
    './subtitleAsset': { downloadSubtitleFile: () => { throw Error('not used'); } },
  });
  ipc.register(() => ({ isDestroyed: () => false, webContents: { send: (_, event) => events.push(event) } }));
  ipc.loadDownloads();
  t.after(async () => {
    ipc.getDownloads().forEach(entry => { entry.status = 'paused'; });
    for (const proc of processes) if (!proc.closed) proc.emit('close', 1);
    await tick();
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('orion-download-resume-test-'));
    fs.rmSync(directory, { recursive: true, force: true });
    const log = path.join(os.tmpdir(), 'orion_dl_' + id + '.log');
    if (fs.existsSync(log)) fs.unlinkSync(log);
  });
  return { ipc, processes, proxies, events, context: () => context, initial,
    task: () => ipc.getDownloads()[0], resume: () => handlers.get('resume-download')({}, { id }),
    pause: () => handlers.get('pause-download')({}, id) };
}
test('concurrent Resume requests start exactly one worker for the existing task', async t => {
  const app = fixture(t), results = await Promise.all([app.resume(), app.resume()]);
  assert.ok(results.every(result => result.ok)); assert.equal(app.processes.length, 1);
  assert.equal(app.ipc.getDownloads().length, 1); assert.equal(app.task().id, app.initial.id); assert.equal(app.task().progress, 31);
});
test('rapid Pause then Resume waits for the old worker to close before starting its replacement', async t => {
  const app = fixture(t, { closeOnPause: false }); await app.resume(); const old = app.processes[0];
  await app.pause(); const resumed = app.resume(); await tick();
  assert.equal(app.processes.length, 1); assert.equal(app.task().status, 'paused');
  // Release the old worker explicitly: a loaded suite may delay setImmediate past a timer.
  old.emit('close', 1);
  assert.equal((await resumed).ok, true); assert.equal(old.closed, true); assert.equal(app.processes.length, 2);
  assert.equal(app.task().status, 'downloading'); assert.equal(app.context().activeProcs.get(app.task().id), app.processes[1]);
});
test('Resume of an already active task is idempotent and does not replace its proxy', async t => {
  const app = fixture(t); await app.resume();
  assert.equal((await app.resume()).ok, true); assert.equal(app.processes.length, 1); assert.equal(app.proxies.length, 1);
});
test('Pause during asynchronous Resume preparation prevents a late worker launch', async t => {
  let release; const done = new Promise(resolve => { release = resolve; });
  const app = fixture(t, { cookies: () => done }); const starting = app.resume(); await tick();
  assert.equal(app.task().status, 'downloading'); await app.pause(); release(false);
  assert.equal((await starting).ok, false); assert.equal(app.processes.length, 0); assert.equal(app.task().status, 'paused');
  assert.equal(app.proxies.length, 1); assert.equal(app.proxies[0].closed, true);
});
test('Pause while tools are being checked retains Paused and emits no late downloading state', async t => {
  let release; const done = new Promise(resolve => { release = resolve; });
  const app = fixture(t, { toolStatus: () => done }); const starting = app.resume(); await tick();
  await app.pause(); release(readyTools());
  assert.equal((await starting).ok, false); assert.equal(app.processes.length, 0); assert.equal(app.task().status, 'paused');
  assert.equal(app.events.some(event => event.status === 'downloading'), false);
});
test('retry continues the same failed task with the original source and bounded complete-fragment policy', async t => {
  const app = fixture(t); app.task().status = 'failed';
  assert.equal((await app.resume()).ok, true);
  assert.equal(app.proxies[0].sourceUrl, app.initial.m3u8Url);
  assert.equal(app.proxies[0].requestContext.referrer, app.initial.m3u8Context.referrer);
  assert.ok(app.processes[0].args.includes('--continue')); assert.ok(app.processes[0].args.includes('--abort-on-unavailable-fragments'));
  assert.ok(app.processes[0].args.includes('http:exp=1:15')); assert.ok(app.processes[0].args.includes('fragment:exp=1:15'));
  assert.equal(app.task().id, app.initial.id); assert.equal(app.task().progress, 31);
});
test('closing Orion retains the current task and normalizes it to a resumable record', async t => {
  const app = fixture(t); await app.resume(); app.ipc.killAllDownloads();
  await new Promise(resolve => setTimeout(resolve, 40)); app.ipc.loadDownloads();
  assert.equal(app.task().id, app.initial.id); assert.equal(app.task().status, 'paused'); assert.equal(app.task().progress, 31);
  assert.equal((await app.resume()).ok, true); assert.equal(app.processes.length, 2);
});

test("existing DASH retries keep their source and use the scoped session rather than old direct transport", async t => {
  const app = fixture(t, {dash:true}); assert.equal((await app.resume()).ok,true);
  assert.equal(app.proxies[0].sourceUrl,app.initial.m3u8Url);
  assert.ok(app.processes[0].args.includes("http://127.0.0.1:1/manifest.mpd"));
  await app.pause(); await new Promise(resolve=>setTimeout(resolve,30)); assert.equal(app.proxies[0].closed,true);
});
test("DASH session startup failure stays failed without a direct worker or a different provider",async t=>{
 const app=fixture(t,{dash:true,proxyFailure:true});assert.equal((await app.resume()).ok,false);
 assert.equal(app.task().status,"failed");assert.equal(app.processes.length,0);assert.equal(app.task().m3u8Url,app.initial.m3u8Url);
});
