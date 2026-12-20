const test = require("node:test");
const assert = require("node:assert/strict");
const { createCipheriv } = require("node:crypto");
const { probeFirstMedia } = require("../../../src/main/downloader/mediaDescendant");
const { inspectMediaProbe } = require("../../../src/main/downloader/candidateValidation");

const candidate = { kind: "hls", url: "https://root.example/video.m3u8" };
const key = Buffer.from("0123456789abcdef");
const ivFor = (sequence) => {
  const iv = Buffer.alloc(16);
  iv.writeBigUInt64BE(BigInt(sequence), 8);
  return iv;
};
function transportStream() {
  const bytes = Buffer.alloc(188 * 8, 0x2a);
  for (let index = 0; index < 8; index++) {
    const offset = index * 188;
    bytes[offset] = 0x47;
    bytes[offset + 1] = 0x40;
    bytes[offset + 2] = 0x00;
    bytes[offset + 3] = 0x10 | index;
  }
  return bytes;
}
const response = (body, type = "text/html", statusCode = 200) => ({
  statusCode, headers: { "content-type": type }, body: Buffer.from(body),
});
function encrypt(bytes, iv = ivFor(0), material = key) {
  const cipher = createCipheriv("aes-128-cbc", material, iv);
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}
async function probe({ playlist, bytes = encrypt(transportStream()), keyResponse = response(key), observed } = {}) {
  const root = response(playlist || '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:6,\nfirst.ts', "application/vnd.apple.mpegurl");
  const calls = [];
  const checked = await probeFirstMedia(candidate, root, async (url, source, options) => {
    calls.push({ url, source, options });
    if (url.endsWith("key.bin") || url.endsWith("second-key.bin")) return keyResponse;
    if (observed && !url.endsWith(observed)) throw new Error("wrong segment");
    return response(bytes);
  });
  return { checked, calls };
}

test("a mislabeled AES-128 segment is verified only after bounded decryption proves video", async () => {
  const { checked, calls } = await probe();
  assert.equal(checked.ok, true);
  assert.equal(checked.verified, true);
  const keyCall = calls.find((call) => call.url.endsWith("key.bin"));
  assert.equal(keyCall.source, candidate);
  assert.equal(keyCall.options.maxBytes, 17);
  assert.equal(keyCall.options.referer, candidate.url);
  assert.equal(keyCall.options.range, undefined);
  assert.equal(calls[0].options.maxBytes, 4096);
});

test("implicit IV uses the exact selected segment's media sequence", async () => {
  const { checked } = await probe({
    playlist: '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:257\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:6,\nfirst.ts',
    bytes: encrypt(transportStream(), ivFor(257)),
  });
  assert.equal(checked.ok, true);
});

test("explicit 128-bit IV and applicable key rotation are honored", async () => {
  const iv = Buffer.from("aabbccddeeff00112233445566778899", "hex");
  const { checked, calls } = await probe({
    playlist: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="second-key.bin",IV=0xaabbccddeeff00112233445566778899\n#EXTINF:6,\nfirst.ts',
    bytes: encrypt(transportStream(), iv),
  });
  assert.equal(checked.ok, true);
  assert.ok(calls.some((call) => call.url.endsWith("second-key.bin")));
});

test("the exact observed later segment keeps its sequence and rotated key", async () => {
  const streams = require("../../../src/main/downloader/streamCandidates");
  streams.clearCandidates();
  const capture = streams.beginCaptureSession({ sourceId: "vixsrc", mediaIdentity: { mediaType: "movie", mediaId: 1 } });
  streams.bindWebContents(capture.id, 707);
  const summary = streams.addCandidate({ sessionId: capture.id, webContentsId: 707, url: candidate.url });
  streams.recordObservedRequest({ webContentsId: 707, url: "https://root.example/later.ts", requestHeaders: {} });
  const source = streams.resolveCandidate(summary.id);
  const calls = [];
  const root = response('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:42\n#EXT-X-KEY:METHOD=AES-128,URI="first-key.bin"\n#EXTINF:6,\nfirst.ts\n#EXT-X-KEY:METHOD=AES-128,URI="second-key.bin"\n#EXTINF:6,\nlater.ts');
  const checked = await probeFirstMedia(source, root, async (url) => {
    calls.push(url);
    return response(url.endsWith("second-key.bin") ? key : encrypt(transportStream(), ivFor(43)));
  });
  assert.equal(checked.ok, true);
  assert.deepEqual(calls, ["https://root.example/later.ts", "https://root.example/second-key.bin"]);
  streams.endCaptureSession(capture.id);
  streams.clearCandidates();
});

test("METHOD=NONE preserves the existing unencrypted inspection and makes no key request", async () => {
  const { checked, calls } = await probe({
    playlist: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:6,\nfirst.ts',
    bytes: transportStream(),
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, "not_media");
  assert.equal(calls.length, 1);
  assert.equal(inspectMediaProbe(response(transportStream(), "video/mp2t")).ok, true);
});

test("documents, subtitles, images and opaque bytes do not become video by declaring AES-128", async () => {
  for (const plaintext of [
    Buffer.from("<html>blocked</html>"), Buffer.from('{"denied":true}'),
    Buffer.from("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA cue."),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(1024, 0x2a),
  ]) {
    const { checked } = await probe({ bytes: encrypt(plaintext) });
    assert.equal(checked.ok, false);
    assert.equal(checked.code, "not_media");
  }
});

test("a wrong key or IV does not establish video readiness", async () => {
  const wrongKey = response(Buffer.alloc(16, 0x8f));
  assert.equal((await probe({ keyResponse: wrongKey })).checked.ok, false);
  const { checked } = await probe({
    playlist: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0xffffffffffffffffffffffffffffffff\n#EXTINF:6,\nfirst.ts',
  });
  assert.equal(checked.ok, false);
});

test("empty, truncated and oversized key material fails closed", async () => {
  for (const size of [0, 15, 17]) {
    const { checked } = await probe({ keyResponse: response(Buffer.alloc(size)) });
    assert.equal(checked.ok, false);
    assert.equal(checked.code, "invalid_hls_key");
    assert.equal(checked.diagnostic.stage, "hls_key");
  }
});

test("key HTTP rejection remains a rejection and media HTTP failure skips key acquisition", async () => {
  const denied = await probe({ keyResponse: response("denied", "text/plain", 403) });
  assert.equal(denied.checked.ok, false);
  assert.equal(denied.checked.code, "http_403");
  assert.equal(denied.checked.diagnostic.stage, "hls_key");
  const calls = [];
  const root = response('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:6,\nfirst.ts');
  const result = await probeFirstMedia(candidate, root, async (url) => {
    calls.push(url); return response("denied", "text/plain", 401);
  });
  assert.equal(result.code, "http_401");
  assert.equal(calls.length, 1);
});

test("invalid IV, key URI and unsupported key format never reach the key fetcher", async () => {
  for (const declaration of [
    'METHOD=AES-128,URI="key.bin",IV=0xnothex',
    'METHOD=AES-128,URI="key.bin",IV=0x' + "a".repeat(33),
    'METHOD=AES-128,URI="file:///private/key"',
    'METHOD=AES-128,URI="key.bin",KEYFORMAT="com.example.drm"',
    'METHOD=SAMPLE-AES,URI="key.bin"',
  ]) {
    const { checked, calls } = await probe({ playlist: "#EXTM3U\n#EXT-X-KEY:" + declaration + "\n#EXTINF:6,\nfirst.ts" });
    assert.equal(checked.ok, false);
    assert.equal(calls.length, 1);
  }
});

test("encrypted initialization maps require the declared IV", async () => {
  const { checked, calls } = await probe({
    playlist: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nfirst.ts',
  });
  assert.equal(checked.ok, false);
  assert.equal(calls.length, 1);
});

test("key network protection errors propagate with a bounded redacted failing stage", async () => {
  const root = response('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://other.example/key.bin?secret=private"\n#EXTINF:6,\nfirst.ts');
  await assert.rejects(probeFirstMedia(candidate, root, async (url) => {
    if (url.includes("key.bin")) throw Object.assign(new Error("Media destination is not public"), { code: "ERR_ACCESS_DENIED" });
    return response(encrypt(transportStream()));
  }), (error) => {
    assert.equal(error.downloadDiagnostic.stage, "hls_key");
    assert.equal(error.downloadDiagnostic.host, "other.example");
    assert.doesNotMatch(JSON.stringify(error.downloadDiagnostic), /secret=private/);
    return true;
  });
});

test("truncated encrypted prefixes and arbitrary clear binary still fail a document MIME", async () => {
  assert.equal((await probe({ bytes: Buffer.alloc(8) })).checked.ok, false);
  const root = response("#EXTM3U\n#EXTINF:6,\nfirst.ts");
  const checked = await probeFirstMedia(candidate, root, async () => response(Buffer.alloc(4096, 0x2a)));
  assert.equal(checked.ok, false);
  assert.equal(checked.code, "not_media");
});
