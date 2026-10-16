const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const {
  addCandidate, beginCaptureSession, bindWebContents, clearCandidates, recordObservedRequest,
} = require("../../../src/main/downloader/streamCandidates");

function loadPreflight(fetchViaPlayerSession) {
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "./hlsProxy" && parent?.filename?.endsWith("preflight.js")) return { fetchViaPlayerSession };
    return original.call(this, request, parent, isMain);
  };
  const path = require.resolve("../../../src/main/downloader/preflight");
  delete require.cache[path];
  try { return require(path).preflightCandidate; } finally { Module._load = original; }
}

function captured(url, kind = "hls") {
  clearCandidates();
  const capture = beginCaptureSession({ sourceId: "vixsrc", mediaIdentity: { mediaType: "movie", mediaId: 1 } });
  bindWebContents(capture.id, 909);
  const candidate = addCandidate({
    sessionId: capture.id, webContentsId: 909, url,
    responseHeaders: { "content-type": kind === "direct" ? "video/mp4" : "application/vnd.apple.mpegurl" },
  });
  return candidate;
}

test("root success and first-media rejection stay unverified with safe stage diagnostics", async () => {
  const candidate = captured("https://root.example/master.m3u8?root-token=private");
  const childUrl = "https://cdn.example/first.ts?child-token=private";
  recordObservedRequest({ url: childUrl, webContentsId: 909,
    requestHeaders: { Authorization: "private-child-value" } });
  const fetch = async (url) => url.includes("master.m3u8")
    ? { statusCode: 200, headers: { "content-type": "application/vnd.apple.mpegurl" },
      body: Buffer.from("#EXTM3U\n#EXTINF:6,\n" + childUrl),
      requestDiagnostic: { headerNames: ["Accept"], authorizationPresent: false, cookiePresent: false } }
    : { statusCode: 403, headers: { "content-type": "text/plain" }, body: Buffer.from("denied"),
      requestDiagnostic: { headerNames: ["Authorization"], authorizationPresent: true, cookiePresent: false } };
  const preflight = loadPreflight(fetch);
  const logs = [];
  const originalInfo = console.info;
  console.info = (...args) => logs.push(args.join(" "));
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.equal(result.code, "http_403");
  assert.equal(result.diagnostic.stage, "first_media");
  assert.equal(result.diagnostic.host, "cdn.example");
  assert.equal(result.diagnostic.observedInPlayer, true);
  assert.equal(result.diagnostic.authorizationPresent, true);
  const serialized = JSON.stringify(result) + logs.join(" ");
  assert.doesNotMatch(serialized, /root-token|child-token|private-child-value/);
});

test("redirect failure names the first failing child without exposing its signed URL", async () => {
  const candidate = captured("https://root.example/master.m3u8?secret=private");
  const preflight = loadPreflight(async (url) => {
    if (url.includes("master.m3u8")) return {
      statusCode: 200, headers: {}, body: Buffer.from("#EXTM3U\n#EXTINF:5,\nhttps://cdn.example/first.ts?secret=private"),
    };
    const error = new Error("redirect rejected: https://cdn.example/first.ts?secret=private");
    error.requestDiagnostic = { headerNames: ["Authorization", "Referer"],
      authorizationPresent: true, cookiePresent: true };
    throw error;
  });
  const originalInfo = console.info;
  console.info = () => {};
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.code, "redirect_denied");
  assert.equal(result.diagnostic.stage, "first_media");
  assert.deepEqual(result.diagnostic.requestHeaderNames, ["Authorization", "Referer"]);
  assert.equal(result.diagnostic.cookiePresent, true);
  assert.doesNotMatch(JSON.stringify(result), /secret=private/);
});

test("network failures retain only a sanitized transport reason", async () => {
  const candidate = captured("https://root.example/master.m3u8");
  const preflight = loadPreflight(async () => {
    const error = new Error("net::ERR_CONNECTION_CLOSED at https://root.example/master.m3u8?token=private");
    throw error;
  });
  const originalInfo = console.info;
  console.info = () => {};
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.code, "network");
  assert.equal(result.diagnostic.transportError, "err_connection_closed");
  assert.doesNotMatch(JSON.stringify(result), /token=private/);
});

test("preflight chooses the exact observed media playlist and segment from the bound session", async () => {
  const candidate = captured("https://root.example/master.m3u8");
  const observedPlaylist = "https://cdn.example/active.m3u8";
  const observedSegment = "https://cdn.example/active.ts";
  recordObservedRequest({ url: observedPlaylist, webContentsId: 909,
    requestHeaders: { Referer: "https://player.example/", Authorization: "playlist-secret" } });
  recordObservedRequest({ url: observedSegment, webContentsId: 909,
    requestHeaders: { Referer: "https://cdn.example/active.m3u8", Authorization: "segment-secret" } });
  const requested = [];
  const fetch = async (url) => {
    requested.push(url);
    if (url.includes("master.m3u8")) return { statusCode: 200,
      headers: { "content-type": "application/vnd.apple.mpegurl" },
      body: Buffer.from("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nhttps://cdn.example/unplayed.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=200\n" + observedPlaylist) };
    if (url === observedPlaylist) return { statusCode: 200,
      headers: { "content-type": "application/vnd.apple.mpegurl" },
      body: Buffer.from("#EXTM3U\n#EXTINF:5,\nhttps://cdn.example/unplayed.ts\n#EXTINF:5,\n" + observedSegment) };
    if (url === observedSegment) return { statusCode: 206,
      headers: { "content-type": "video/mp2t" }, body: Buffer.alloc(4096, 1) };
    throw new Error("Unobserved child was requested");
  };
  const preflight = loadPreflight(fetch);
  const originalInfo = console.info;
  console.info = () => {};
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.deepEqual(requested.slice(1), [observedPlaylist, observedSegment]);
  assert.equal(result.diagnostic.stage, "first_media");
  assert.equal(result.diagnostic.observedInPlayer, true);
  assert.doesNotMatch(JSON.stringify(result.diagnostic), /playlist-secret|segment-secret/);
});

test("an HLS subtitle rendition stays unverified instead of becoming a video download", async () => {
  const candidate = captured("https://root.example/index.m3u8");
  recordObservedRequest({ url: "https://cdn.example/cue.bin", webContentsId: 909,
    requestHeaders: { Referer: "https://root.example/watch" } });
  const preflight = loadPreflight(async (url) => ({
    statusCode: 200, headers: { "content-type": "application/octet-stream" },
    body: Buffer.from(url.endsWith(".m3u8")
      ? "#EXTM3U\n#EXTINF:90,\nhttps://cdn.example/cue.bin\n#EXT-X-ENDLIST"
      : "WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nA subtitle cue.\n"),
  }));
  const originalInfo = console.info;
  console.info = () => {};
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.equal(result.code, "not_media");
  assert.equal(result.diagnostic.stage, "first_media");
  assert.equal(result.diagnostic.observedInPlayer, true);
});

test("AES-128 key verification uses exact observed context without exposing key or signed URLs", async () => {
  const { createCipheriv } = require("node:crypto");
  const streams = require("../../../src/main/downloader/streamCandidates");
  const candidate = captured("https://root.example/video.m3u8?root-secret=private");
  const material = Buffer.from("0123456789abcdef");
  const bytes = Buffer.alloc(188 * 8, 0x2a);
  for (let packet = 0; packet < 8; packet++) {
    bytes[packet * 188] = 0x47;
    bytes[packet * 188 + 3] = 0x10;
  }
  const cipher = createCipheriv("aes-128-cbc", material, Buffer.alloc(16));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const keyUrl = "https://key.example/aes.bin?key-secret=private";
  recordObservedRequest({ url: keyUrl, webContentsId: 909,
    requestHeaders: { Authorization: "key-context-private" } });
  streams.resolveCandidate(candidate.id).requestHeaders = { Authorization: "root-context-private" };
  const preflight = loadPreflight(async (url, owner, options) => {
    if (url.includes("video.m3u8")) return { statusCode: 200, headers: {},
      body: Buffer.from('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="' + keyUrl + '"\n#EXTINF:6,\nhttps://media.example/first.ts') };
    if (url === keyUrl) {
      assert.equal(options.maxBytes, 17);
      assert.equal(streams.requestContextForUrl(owner, url).requestHeaders.Authorization, "key-context-private");
      assert.equal(streams.requestContextForUrl(owner, "https://unknown.example/key.bin").requestHeaders.Authorization, undefined);
      return { statusCode: 200, headers: {}, body: material };
    }
    return { statusCode: 200, headers: { "content-type": "text/html" }, body: ciphertext };
  });
  const logs = [], originalInfo = console.info;
  console.info = (...args) => logs.push(args.join(" "));
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.ok, true);
  assert.equal(result.verified, true);
  assert.equal(result.encrypted, true);
  assert.equal(result.diagnostic.stage, "first_media");
  assert.doesNotMatch(JSON.stringify(result) + logs.join(" "), /root-secret|key-secret|key-context-private|root-context-private|0123456789abcdef/);
});

test("key redirects stay denied through the existing native failing-stage path", async () => {
  const candidate = captured("https://root.example/video.m3u8");
  const preflight = loadPreflight(async (url) => {
    if (url.includes("video.m3u8")) return { statusCode: 200, headers: {},
      body: Buffer.from('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://key.example/aes.bin?secret=private"\n#EXTINF:6,\nfirst.ts') };
    if (url.includes("aes.bin")) throw new Error("redirect rejected: https://key.example/aes.bin?secret=private");
    return { statusCode: 200, headers: { "content-type": "text/html" }, body: Buffer.alloc(4096, 0x2a) };
  });
  const originalInfo = console.info;
  console.info = () => {};
  let result;
  try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.equal(result.code, "redirect_denied");
  assert.equal(result.diagnostic.stage, "hls_key");
  assert.equal(result.diagnostic.host, "key.example");
  assert.doesNotMatch(JSON.stringify(result), /secret=private/);
});
