const test = require('node:test');
const assert = require('node:assert/strict');
const { boundedSelectionMetadata: metadata, safeSelectionMetadata } = require('../../../src/main/downloader/probeFailureDiagnostics');
const { safeRecord } = require('../../../src/main/downloader/preflightDiagnostics');
const { probeFirstMedia } = require('../../../src/main/downloader/mediaDescendant');

const fail = { statusCode: 400 };
const parent = 'https://cdn.test/private/root.m3u8?token=PRIVATE';

for (const [label, raw, kind] of [
  ['absolute', 'https://cdn.test/private/one.ts', 'absolute'],
  ['protocol', '//cdn.test/private/one.ts', 'protocol_relative'],
  ['root', '/private/one.ts', 'root_relative'],
  ['path', 'one.ts', 'path_relative'],
  ['query', '?segment=PRIVATE', 'query_relative'],
]) {
  test('failed selection reports ' + label + ' reference kind without retaining URLs', () => {
    const result = metadata(fail, { parentUrl: parent, mediaUrl: new URL(raw, parent).href,
      manifest: '#EXTM3U\n#EXTINF:6,\n' + raw });
    assert.equal(result.selectedReferenceKind, kind);
    assert.equal(result.manifestPrefixKind, 'media');
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|https|cdn\.test|one\.ts|segment=/);
  });
}

test('success does not inspect manifest context', () => {
  const context = new Proxy({}, { get() { throw new Error('Success must remain cheap'); } });
  assert.deepEqual(metadata({ statusCode: 200 }, context), {});
});

test('inspection is bounded to 512 existing manifest bytes', () => {
  const result = metadata(fail, { parentUrl: parent, mediaUrl: 'https://cdn.test/one.ts',
    manifest: '#EXTM3U\n' + 'x'.repeat(700) + '\n#EXT-X-BYTERANGE:2@0\none.ts' });
  assert.equal(result.manifestPrefixBytes, 512);
  assert.equal(result.manifestPrefixTruncated, true);
  assert.equal(result.manifestPrefixHasByteRange, false);
  assert.equal(result.selectedReferenceKind, 'not_in_prefix');
});

test('a multibyte prefix truthfully marks byte truncation', () => {
  const result = metadata(fail, { parentUrl: parent, mediaUrl: 'https://cdn.test/one.ts',
    manifest: '界'.repeat(300) });
  assert.equal(result.manifestPrefixBytes, 512);
  assert.equal(result.manifestPrefixTruncated, true);
});

test('byte-range declaration and map URI are reported without creating Range commands', () => {
  const result = metadata(fail, { parentUrl: parent, mediaUrl: 'https://cdn.test/private/init.mp4',
    manifest: '#EXTM3U\n#EXT-X-MAP:URI="init.mp4",BYTERANGE="32@4"\n#EXT-X-BYTERANGE:4@0\none.mp4' });
  assert.equal(result.manifestPrefixHasMap, true);
  assert.equal(result.manifestPrefixHasByteRange, true);
  assert.equal(result.selectedReferenceKind, 'path_relative');
  assert.equal(result.range, undefined);
});

test('variable-shaped URI stays categorized and unresolved by this diagnostic', () => {
  const raw = '{$secret}/one.ts';
  const result = metadata(fail, { parentUrl: parent, mediaUrl: new URL(raw, parent).href,
    manifest: '#EXTM3U\n#EXT-X-DEFINE:NAME="secret",VALUE="PRIVATE"\n#EXTINF:6,\n' + raw });
  assert.equal(result.manifestPrefixHasVariables, true);
  assert.equal(result.targetPathKind, 'variable');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|secret|one\.ts/);
});

test('encoded path and master prefix are classified without decoding or rewriting', () => {
  const raw = 'v%2fPRIVATE.m3u8';
  const result = metadata(fail, { parentUrl: parent, mediaUrl: new URL(raw, parent).href,
    manifest: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3\n' + raw });
  assert.equal(result.manifestPrefixKind, 'master');
  assert.equal(result.targetPathKind, 'encoded');
  assert.equal(result.selectedReferenceKind, 'path_relative');
});

test('unknown inputs fail closed to bounded scalar categories', () => {
  const result = metadata(fail, { parentUrl: 'bad', mediaUrl: 'bad' });
  assert.equal(result.targetPathKind, 'unknown');
  assert.equal(result.selectedReferenceKind, 'not_in_prefix');
});

test('safe record rejects raw objects, unknown enums and non-boolean injected values', () => {
  const malicious = { manifestPrefixBytes: 513, manifestPrefixKind: 'PRIVATE', targetPathKind: 'PRIVATE',
    selectedReferenceKind: 'https://PRIVATE', manifestPrefixHasMap: 'PRIVATE',
    manifestPrefixHasKey: { token: 'PRIVATE' }, manifest: 'PRIVATE' };
  assert.deepEqual(safeSelectionMetadata(malicious), {});
  const result = safeRecord({}, 'x', { ok: false, diagnostic: malicious });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|manifestPrefix/);
});

test('successful safe record keeps its existing diagnostic fields', () => {
  const result = safeRecord({ sourceId: 'vidlink' }, 'x', { ok: true, verified: true,
    diagnostic: { stage: 'first_media', statusCode: 200, host: 'cdn.test', bytesRead: 4096 } });
  assert.match(result.at, /^\d{4}-\d{2}-\d{2}T/);
  delete result.at;
  assert.deepEqual(result, {
    sourceId: 'vidlink', candidateId: 'x', outcome: 'ready', code: '', stage: 'first_media',
    host: 'cdn.test', crossOrigin: false, observedInPlayer: false, statusCode: 200,
    contentType: '', contentLength: null, bytesRead: 4096, transportError: '',
    requestHeaderNames: [], authorizationPresent: false, cookiePresent: false,
  });
});

for (const status of [200, 400]) {
  test('production probe preserves the bounded request and admission at HTTP ' + status, async () => {
    const body = '#EXTM3U\n#EXTINF:6,\none.ts';
    const candidate = { kind: 'hls', url: parent, sourceId: 'vidlink' };
    const calls = [];
    const result = await probeFirstMedia(candidate, { statusCode: 200, body: Buffer.from(body) },
      async (url, selectedCandidate, options) => {
        calls.push({ url, selectedCandidate, options });
        return { statusCode: status, headers: { 'content-type': status === 200 ? 'video/mp2t' : 'application/json' },
          body: status === 200 ? Buffer.alloc(188, 0x47) : Buffer.from('{"error":"Bad request"}') };
      });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://cdn.test/private/one.ts');
    assert.equal(calls[0].selectedCandidate, candidate);
    assert.deepEqual(calls[0].options, { referer: parent, maxBytes: 4096 });
    assert.equal(result.ok, status === 200);
    if (status === 200) {
      assert.equal(result.code, undefined);
      assert.equal(result.diagnostic.manifestPrefixBytes, undefined);
      assert.equal(result.diagnostic.manifestPrefixKind, undefined);
    } else {
      assert.equal(result.code, 'http_400');
      assert.equal(result.diagnostic.manifestPrefixKind, 'media');
      assert.equal(result.diagnostic.selectedReferenceKind, 'path_relative');
      assert.equal(result.diagnostic.range, undefined);
    }
  });
}
