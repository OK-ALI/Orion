const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const mobileRoot = path.resolve(__dirname, '..');
const selectorPath = path.join(mobileRoot, 'src/features/downloads/downloadCandidateCapture.ts');
const moduleObject = { exports: {} };
let onCandidate;
const js = ts.transpileModule(fs.readFileSync(selectorPath, 'utf8'), {
  fileName: selectorPath,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('exports', 'require', 'module', js)(moduleObject.exports, (id) => {
  if (id === 'react-native') return {
    Platform: { OS: 'android' },
    NativeModules: {},
    DeviceEventEmitter: { addListener: (_name, listener) => {
      onCandidate = listener;
      return { remove() { onCandidate = undefined; } };
    } },
  };
  if (id === '@orion/shared/sources') return { getRegisteredSource: (id) => ({ id, supportsDownloads: true }) };
  throw new Error('Unexpected import: ' + id);
}, moduleObject);
const {
  beginMobileDownloadCaptureSessionV1,
  getHlsDownloadCandidateWaitMsV1,
  getMobileDownloadCandidateSnapshotsV1,
  normalizeMobileDownloadCandidateEventV1,
  selectMobileDownloadCandidateForItemV1,
} = moduleObject.exports;

const ID = (character) => character.repeat(24);
const video1080 = ID('1');
const video720 = ID('2');
const audio1080 = ID('3');
const audio720 = ID('4');
const group1080 = ID('5');
const group720 = ID('6');
const videoDecl1080 = ID('7');
const videoDecl720 = ID('8');
const audioDecl1080 = ID('9');
const audioDecl720 = ID('a');
const master = ID('b');
const session = {
  playbackSessionId: 'capture-1',
  sourceId: 'vixsrc',
  providerClass: null,
  itemKey: 'series:example:s1:e7',
  media: { id: 'example', mediaType: 'tv', libraryKind: 'series', season: 1, episode: 7 },
};

const highVariant = {
  playlistId: video1080, variantId: videoDecl1080, height: 1080, audioGroupId: group1080, requiresAudioCompanion: true,
};
const lowVariant = {
  playlistId: video720, variantId: videoDecl720, height: 720, audioGroupId: group720, requiresAudioCompanion: true,
};
function masterEvidence(highCompanion = 'reachable', lowCompanion = 'reachable') {
  const high = {
    ...highVariant, audio: 'unknown', audioCompanion: highCompanion, audioRenditionId: audio1080, audioDeclarationId: audioDecl1080,
  };
  const low = {
    ...lowVariant, audio: 'unknown', audioCompanion: lowCompanion, audioRenditionId: audio720, audioDeclarationId: audioDecl720,
  };
  return {
    kind: 'master', playlistId: master, variants: [highVariant, lowVariant],
    audioRenditions: [
      { renditionId: audioDecl1080, playlistId: audio1080, audioGroupId: group1080 },
      { renditionId: audioDecl720, playlistId: audio720, audioGroupId: group720 },
    ],
    qualities: { best: high, '1080p': high, '720p': low },
  };
}

function candidateEvent(candidateId, evidence, options = {}) {
  const candidateSession = options.session ?? session;
  const state = options.state ?? 'ready';
  const kind = options.kind ?? 'hls';
  const checkedAt = options.checkedAt ?? Date.now();
  return {
    schemaVersion: 1,
    candidateId,
    requestContextId: 'context-' + candidateId,
    playbackSessionId: candidateSession.playbackSessionId,
    sourceId: candidateSession.sourceId,
    manifestKind: options.manifestKind ?? kind,
    expiry: 'time-bounded',
    protection: 'clear',
    capturedAt: options.capturedAt ?? checkedAt,
    capabilities: { orionLibrary: state === 'ready', deviceStorage: kind !== 'direct', resumable: true },
    preflight: {
      schemaVersion: 1, candidateId, state, reachability: state === 'ready' ? 'reachable' : 'unknown',
      resolvedManifestKind: kind, expiry: 'time-bounded', protection: 'clear', storageRequirement: 'unknown',
      requestContextReady: state === 'ready', descendantCount: options.descendants ?? 484, checkedAt,
      reasonCode: options.reasonCode, hlsEvidence: evidence,
    },
  };
}

function makeCandidate(candidateId, evidence, options = {}) {
  const normalized = normalizeMobileDownloadCandidateEventV1(candidateEvent(candidateId, evidence, options), options.session ?? session);
  assert.ok(normalized);
  return normalized;
}

function media(name, playlistId, audio = 'unknown', options = {}) {
  return makeCandidate(name, { kind: 'media', playlistId, audio, capturedPlaylistId: options.capturedPlaylistId }, options);
}
function parent(evidence = masterEvidence(), options = {}) {
  return makeCandidate('master', evidence, { descendants: 20, ...options });
}
function choose(values, quality = 'best', method = 'auto') {
  return selectMobileDownloadCandidateForItemV1(session.itemKey, method, values, 'orion-library', 'vixsrc', quality);
}

test('an encrypted separate-audio master outranks both unverified standalone legs', () => {
  const source = parent();
  const video = media('video-leaf', video1080, 'unknown', { capturedAt: 100 });
  const audio = media('audio-leaf', audio1080, 'unknown', { capturedAt: 101 });
  const values = [audio, video, source];
  const legacy = selectMobileDownloadCandidateForItemV1(session.itemKey, 'auto', values);
  assert.equal(legacy.candidate.candidateId, 'audio-leaf');
  assert.equal(choose(values).candidate.candidateId, 'master');
  assert.equal(choose([video, source]).candidate.candidateId, 'master');
  assert.equal(source.candidate.preflight.hlsEvidence.qualities.best.audio, 'unknown');
});

test('a delayed master blocks known leaves while checking and after the wait expires', () => {
  const video = media('video-leaf', video1080);
  const audio = media('audio-leaf', audio1080);
  const pending = parent(masterEvidence('unverified'), { state: 'checking', manifestKind: 'extensionless' });
  const values = [video, audio, pending];
  assert.equal(choose(values), null);
  const pendingLegacy = selectMobileDownloadCandidateForItemV1(session.itemKey, 'auto', values);
  assert.ok(getHlsDownloadCandidateWaitMsV1(session.itemKey, pendingLegacy, 'best', values) > 0);
  assert.equal(choose([video, audio, parent()]).candidate.candidateId, 'master');

  const expired = Date.now() - 10_000;
  const aged = [media('video-aged', video1080, 'unknown', { checkedAt: expired }), pending];
  const agedLegacy = selectMobileDownloadCandidateForItemV1(session.itemKey, 'auto', aged);
  assert.equal(getHlsDownloadCandidateWaitMsV1(session.itemKey, agedLegacy, 'best', aged), 0);
  assert.equal(choose(aged), null);
});

test('an unreachable companion cannot release a linked standalone, even with a terminal unknown manifest kind', () => {
  const failed = parent(masterEvidence('unavailable'), { state: 'unreachable', kind: 'unknown', manifestKind: 'extensionless' });
  assert.equal(failed.candidate.preflight.hlsEvidence.kind, 'master');
  assert.equal(choose([media('video-leaf', video1080), failed]), null);
  assert.equal(choose([media('audio-leaf', audio1080), failed]), null);
  assert.equal(choose([media('standalone', ID('e')), failed]), null);
});

test('a claimed reachable companion without its exact declaration is incomplete', () => {
  const malformed = masterEvidence();
  malformed.audioRenditions = malformed.audioRenditions.slice(1);
  const source = parent(malformed);
  assert.equal(source.candidate.preflight.hlsEvidence.qualities.best.audioCompanion, 'unavailable');
  assert.equal(choose([media('video-leaf', video1080), source]), null);
});

test('a shared audio playlist does not transfer reachability to a different rendition group', () => {
  const topology = masterEvidence();
  topology.audioRenditions[1] = { ...topology.audioRenditions[1], playlistId: audio1080 };
  topology.qualities['720p'] = { ...topology.qualities['720p'], audioRenditionId: audio1080, audioDeclarationId: audioDecl1080 };
  const invalid = parent(topology);
  assert.equal(invalid.candidate.preflight.hlsEvidence.qualities['720p'].audioCompanion, 'unavailable');
  assert.equal(choose([media('video-720', video720), invalid], '720p'), null);
  assert.equal(choose([media('video-1080', video1080), invalid], '1080p').candidate.candidateId, 'master');
});

test('a proven multiplexed standalone remains eligible when a related master lacks its companion', () => {
  const muxed = media('multiplexed', video1080, 'multiplexed');
  assert.equal(choose([muxed, parent(masterEvidence('unavailable'))]).candidate.candidateId, 'multiplexed');
});

test('a confirmed audio-only standalone is ineligible as primary media even without its parent', () => {
  assert.equal(choose([media('audio-only', audio1080, 'audio-only')]), null);
});

test('an unlinked VixSrc standalone stays unknown and is ineligible without its master', () => {
  const standalone = media('unlinked', ID('f'), 'unknown');
  assert.equal(standalone.candidate.preflight.hlsEvidence.audio, 'unknown');
  assert.equal(choose([standalone]), null);
  assert.equal(choose([standalone, parent()]).candidate.candidateId, 'master');
});

test('the selected master uses exact requested-quality evidence without falling back to a lower variant', () => {
  const source = parent(masterEvidence('unavailable', 'reachable'));
  const leaves = [media('video-1080', video1080), media('video-720', video720), media('audio-720', audio720)];
  assert.equal(choose([...leaves, source], '1080p'), null);
  const at720 = choose([...leaves, source], '720p');
  assert.equal(at720.candidate.candidateId, 'master');
  assert.equal(at720.candidate.preflight.hlsEvidence.qualities['720p'].height, 720);

  const fallback = masterEvidence('unavailable');
  fallback.qualities['1080p'] = fallback.qualities['720p'];
  assert.equal(choose([media('audio-720', audio720), parent(fallback)], '1080p'), null);
});

test('an exact captured URL identity links a redirected media candidate to its parent', () => {
  const leaf = media('redirected-video', ID('c'), 'unknown', { capturedPlaylistId: video1080 });
  assert.equal(choose([leaf, parent()]).candidate.candidateId, 'master');
});

test('a master from another capture and legacy candidates do not inherit the new relationship rule', () => {
  const legacySession = { ...session, sourceId: 'vidlink' };
  const leaf = media('legacy-leaf', video1080, 'unknown', { session: legacySession });
  const foreign = parent(masterEvidence('unavailable'), { session: { ...legacySession, playbackSessionId: 'foreign-capture' } });
  const chooseLegacy = (values) => selectMobileDownloadCandidateForItemV1(session.itemKey, 'auto', values, 'orion-library', 'vidlink', 'best');
  assert.equal(chooseLegacy([leaf, foreign]).candidate.candidateId, 'legacy-leaf');
  const oldMaster = masterEvidence('unavailable');
  delete oldMaster.audioRenditions;
  Object.values(oldMaster.qualities).forEach((variant) => delete variant.audioCompanion);
  assert.equal(chooseLegacy([leaf, parent(oldMaster, { session: legacySession })]).candidate.candidateId, 'legacy-leaf');
});

test('DASH and direct routing remain unchanged and Direct stays out of fragment selection', () => {
  const dash = makeCandidate('dash', undefined, { kind: 'dash' });
  const direct = makeCandidate('direct', undefined, { kind: 'direct' });
  assert.equal(choose([dash, direct]).candidate.candidateId, 'dash');
  assert.equal(choose([dash, direct]).resolvedMethod, 'fragments');
  assert.equal(choose([direct]).resolvedMethod, 'direct');
  assert.equal(choose([direct], 'best', 'fragments'), null);
});

test('URLs and credential-shaped fields on relationship metadata do not cross normalization', () => {
  const topology = masterEvidence();
  topology.qualities.best.url = 'https://example.invalid/resource?token=opaque';
  topology.audioRenditions[0].cookie = 'fixture-secret';
  topology.variants.push({ ...highVariant, playlistId: 'https://example.invalid/not-an-id' });
  const evidence = parent(topology).candidate.preflight.hlsEvidence;
  assert.equal(evidence.variants.length, 2);
  assert.doesNotMatch(JSON.stringify(evidence), /https:|fixture-secret|cookie|token=/);
});

test('Case A: a linked multiplexed standalone needs an unambiguous exact height', () => {
  const leaf = media('muxed-720', video720, 'multiplexed');
  const ambiguous = masterEvidence('unverified', 'unverified');
  const alternate = { ...lowVariant, height: 480, variantId: ID('e') };
  ambiguous.variants = [lowVariant, alternate];
  ambiguous.qualities = {
    '1080p': ambiguous.qualities['720p'],
    '720p': ambiguous.qualities['720p'],
    '480p': { ...ambiguous.qualities['720p'], ...alternate },
  };
  const pending = parent(ambiguous, { state: 'checking' });
  const values = [leaf, pending];
  assert.equal(choose(values, '1080p'), null);
  assert.equal(choose(values, '720p'), null);

  const known = parent(masterEvidence('unavailable', 'unavailable'), { state: 'unreachable' });
  assert.equal(choose([leaf, known], '1080p'), null);
  assert.equal(choose([leaf, known], '720p').candidate.candidateId, 'muxed-720');

  const conflictingAlias = media('muxed-alias', video720, 'multiplexed', { capturedPlaylistId: video1080 });
  assert.equal(choose([conflictingAlias, known], '720p'), null);

  const inBand = {
    ...masterEvidence(), variants: [{ ...lowVariant, requiresAudioCompanion: false }], audioRenditions: [], qualities: {},
  };
  assert.equal(choose([leaf, parent(inBand, { state: 'checking' })], '1080p'), null);
});

test('Case B: a terminal HLS relationship event cannot suppress a ready same-provider Direct candidate', () => {
  const release = beginMobileDownloadCaptureSessionV1(session);
  try {
    assert.equal(typeof onCandidate, 'function');
    onCandidate(candidateEvent('ready-direct', undefined, { kind: 'direct' }));
    assert.equal(choose(getMobileDownloadCandidateSnapshotsV1()).resolvedMethod, 'direct');

    onCandidate(candidateEvent('terminal-hls', masterEvidence('unavailable'), {
      state: 'unsupported', kind: 'unknown', manifestKind: 'extensionless',
      reasonCode: 'hls-audio-relationship-unavailable',
    }));
    const snapshots = getMobileDownloadCandidateSnapshotsV1();
    const hls = snapshots.find((entry) => entry.candidate.candidateId === 'terminal-hls');
    assert.equal(hls.candidate.preflight.hlsEvidence.kind, 'master');
    assert.equal(hls.candidate.preflight.reasonCode, 'hls-audio-relationship-unavailable');
    assert.equal(choose(snapshots, '1080p').candidate.candidateId, 'ready-direct');
    assert.equal(choose(snapshots, '1080p').resolvedMethod, 'direct');
    assert.equal(choose(snapshots, '1080p', 'fragments'), null);
  } finally {
    release();
  }
});

test('Case C: master topology arriving after the bounded wait governs the next selection', () => {
  const expired = Date.now() - 10_000;
  const leaf = media('initially-unlinked', video720, 'unknown', { checkedAt: expired });
  const preTopology = [leaf];
  assert.equal(choose(preTopology, '1080p'), null);
  const tentative = selectMobileDownloadCandidateForItemV1(session.itemKey, 'auto', preTopology);
  assert.equal(tentative.candidate.candidateId, 'initially-unlinked');
  assert.equal(getHlsDownloadCandidateWaitMsV1(session.itemKey, tentative, '1080p', preTopology), 0);

  const lateChecking = parent(masterEvidence('unverified', 'unverified'), { state: 'checking' });
  const withTopology = [leaf, lateChecking];
  assert.equal(getHlsDownloadCandidateWaitMsV1(session.itemKey, tentative, '1080p', withTopology), 0);
  assert.equal(choose(withTopology, '1080p'), null);
  assert.equal(choose([...withTopology].reverse(), '1080p'), null);

  const lowerOnly = masterEvidence();
  lowerOnly.variants = [lowVariant];
  lowerOnly.qualities.best = lowerOnly.qualities['720p'];
  lowerOnly.qualities['1080p'] = lowerOnly.qualities['720p'];
  assert.equal(choose([leaf, parent(lowerOnly)], '1080p'), null);

  const lateReady = [parent(), leaf];
  assert.equal(choose(lateReady, '1080p').candidate.candidateId, 'master');
  assert.equal(choose([...lateReady].reverse(), '1080p').candidate.preflight.hlsEvidence.qualities['1080p'].height, 1080);
});

test('VixSrc Best requires an established height even when the standalone is multiplexed', () => {
  const leaf = media('muxed', video720, 'multiplexed');
  const topology = parent(masterEvidence('unavailable', 'unavailable'), { state: 'checking' });
  const foreign = parent(masterEvidence(), { session: { ...session, playbackSessionId: 'foreign-capture' }, state: 'checking' });
  assert.equal(choose([leaf]), null);
  assert.equal(choose([leaf, foreign]), null);
  assert.equal(choose([leaf, topology]).candidate.candidateId, 'muxed');
  assert.equal(choose([leaf, topology], '720p').candidate.candidateId, 'muxed');
  assert.equal(choose([leaf, topology], '1080p'), null);
});

test('VixSrc rejects a video-only standalone even with a declared height', () => {
  const leaf = media('video-only', video720, 'missing');
  const topology = parent(masterEvidence('unavailable', 'unavailable'), { state: 'checking' });
  assert.equal(choose([leaf, topology]), null);
});

test('VixSrc does not promote a multiplexed playlist used as an audio rendition', () => {
  const leaf = media('audio-role', video720, 'multiplexed');
  const topology = masterEvidence('unavailable', 'unavailable');
  topology.audioRenditions[0] = { ...topology.audioRenditions[0], playlistId: video720 };
  assert.equal(choose([leaf, parent(topology, { state: 'checking' })]), null);
});

test('Start submits the original candidate ID and quality, and failed native admission precedes durable insertion', () => {
  const read = (relative) => fs.readFileSync(path.join(mobileRoot, relative), 'utf8');
  const start = read('src/features/downloads/downloadStart.ts');
  const bridge = read('src/features/downloads/nativeDownloadEngine.ts');
  const nativeDir = 'plugins/orion-cinema-webview-native/';
  const module = read(nativeDir + 'OrionDownloadEngineModule.kt');
  const runtime = read(nativeDir + 'OrionDownloadTransferRuntime.kt');
  assert.match(start, /candidateId: candidate\.candidateId,[\s\S]*?requestedQuality: preferences\.preferredQuality,/);
  assert.match(bridge, /module\.startJob\(JSON\.stringify\(\{[\s\S]*?job: safeJob,/);
  const startBody = module.slice(module.indexOf('private fun startJobInternal'), module.indexOf('fun pauseJob'));
  assert.match(startBody, /val candidateId = job\.optString\("candidateId"\)\.trim\(\)[\s\S]*?val requestedQuality = job\.optString\("requestedQuality", ""\)\s+val transfer = OrionDownloadTransferRuntime\.bind\(candidateId, jobId, requestedQuality\)\s+if \(transfer == null\) \{\s+promise\.reject\("DOWNLOAD_SOURCE_REFRESH_REQUIRED"[^\n]+\s+return\s+\}[\s\S]*?OrionDownloadJobStore\.createJob\(payload, transfer\)/);
  assert.match(runtime, /bindRequestContext\(candidateId, jobId, newJobQuality\)/);
});
