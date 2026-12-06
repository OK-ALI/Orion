const test = require('node:test');
const assert = require('node:assert/strict');
const { loader, read } = require('./helpers/animeModules.cjs');
const { hookHarness } = require('./helpers/playerHookHarness.cjs');
const route = 'apps/mobile/src/features/playback/';

function repository(...episodes) {
  const assets = episodes.map(episode => ({
    assetId: 'asset-' + episode, media: { id: 91, mediaType: 'tv', libraryKind: 'series', season: 1, episode },
    destination: 'orion-library', playInOrion: true, availability: 'verified', container: 'mp4', mimeType: 'video/mp4',
  }));
  return {
    assets, offlineEntries: assets.map(asset => ({
      media: asset.media, title: 'Drama', primaryAssetId: asset.assetId, assetIds: [asset.assetId],
      episodeTitle: 'Episode ' + asset.media.episode,
    })),
  };
}

function candidateHelper(state) {
  return loader({
    react: {}, 'react-native': {}, 'expo-router': {}, 'react/jsx-runtime': {},
    '../../components/player/PlayerStateOverlay': {},
    '../downloads/downloadRepository': { readMobileDownloadRepositoryV1: () => state },
    '../library/offlineArtworkCache': { getOfflineArtworkUri: () => null },
    '../library/offlineArtworkPolicy': { artworkIdentityKey: () => null },
  })(route + 'OfflineUpNext.tsx').getNativeOfflineSuccessor;
}
const origin = episode => ({ assetId: 'asset-' + episode, id: '91', season: 1, episode });

test('Episode 6 to 7 and Episode 7 to 8 use exact finalized assets, including on repeated lookups', () => {
  const state = repository(6, 7, 8, 9);
  const next = candidateHelper(state);
  assert.equal(next(origin(6)).assetId, 'asset-7');
  assert.equal(next(origin(7)).assetId, 'asset-8');
  assert.equal(next(origin(7)).episode, 8);
  state.assets[2].availability = 'missing';
  assert.equal(next(origin(7)), null, 'do not skip the unavailable exact next episode');
  state.assets[2].availability = 'verified';
  state.assets[2].media.season = 2;
  assert.equal(next(origin(7)), null);
});

test('same-asset replays get new IDs; handoff authorization is exact, interruptible, and single-use', () => {
  const listeners = new Set();
  const AppState = { currentState: 'active', addEventListener(_event, fn) {
    listeners.add(fn); return { remove() { listeners.delete(fn); } };
  } };
  const lifecycle = loader({ 'react-native': { AppState } })(route + 'offlineUpNextLifecycle.ts');
  const initial = lifecycle.createOfflinePlaybackSessionId();
  const replay = lifecycle.createOfflinePlaybackSessionId();
  assert.notEqual(initial, replay);
  let current = { key: 'episode-7' };
  const issue = originSessionId => lifecycle.prepareOfflineUpNextLaunch({
    originSessionId, assetId: 'asset-8', playbackIdentity: 'tv:91:s1:e8',
    getCurrentRoute: () => current, subscribeToNavigation: () => () => {},
  });
  let authorization = issue(initial);
  current = { key: 'episode-8', params: { offlineAssetId: 'asset-8', offlineUpNext: authorization.token } };
  assert.equal(lifecycle.consumeOfflineUpNextLaunch(authorization.token, 'asset-9', 'tv:91:s1:e8'), false);
  assert.equal(lifecycle.consumeOfflineUpNextLaunch(authorization.token, 'asset-8', 'tv:91:s1:e9'), false);
  assert.equal(lifecycle.consumeOfflineUpNextLaunch(authorization.token, 'asset-8', 'tv:91:s1:e8'), true);
  assert.equal(lifecycle.consumeOfflineUpNextLaunch(authorization.token, 'asset-8', 'tv:91:s1:e8'), false);

  current = { key: 'episode-7-replay' };
  authorization = issue(replay);
  assert.ok(authorization.token.startsWith(replay));
  for (const fn of [...listeners]) fn('background');
  current = { key: 'episode-8-after-background', params: { offlineAssetId: 'asset-8', offlineUpNext: authorization.token } };
  assert.equal(lifecycle.canLaunchOfflineSuccessor(authorization.token, 'asset-8', 'tv:91:s1:e8'), false);
  assert.equal(listeners.size, 0);
});

test('finalized bridge drops same-asset stale progress and sends the saved resume position', async () => {
  const h = hookHarness();
  const launches = [], received = [], handedOff = [];
  let receive;
  let resolve;
  const event = (_, props) => ({ props });
  const theme = { theme: {}, preferences: {} };
  const mockTelemetry = {
    emitTelemetry(value) { received.push(value); return { accepted: false }; },
    getVerifiedSnapshot: () => null, flush() {},
  };
  const load = loader({
    react: h.react, 'react/jsx-runtime': { jsx: event, jsxs: event }, 'react-native': { View: 'View' },
    '../../components/player/PlayerStateOverlay': { PlayerStateOverlay: 'Overlay' },
    '../../context/LibraryContext': { useLibraryPlaybackActions: () => ({ recordPlayback() {} }) },
    '../../context/ThemeContext': { useOrionTheme: () => theme },
    '../downloads/nativeDownloadEngine': {
      subscribeNativeFinalizedPlayerProgressV1(fn) { receive = fn; return () => {}; },
      launchNativeFinalizedPlayerV1(input) { launches.push(input); return new Promise(done => { resolve = done; }); },
    },
    './OfflineUpNext': { getNativeOfflineSuccessor: () => ({ assetId: 'asset-9' }) },
    './offlineUpNextLifecycle': { createOfflinePlaybackSessionId: () => 'offline-player-real-2' },
    './presentationPreferences': { getPresentationPreference: () => 'fit', savePresentationPreference() {} },
    './usePlaybackTelemetryController': { usePlaybackTelemetryController: () => mockTelemetry },
  });
  const surface = load(route + 'OrionFinalizedPlayerActivitySurface.tsx').OrionFinalizedPlayerActivitySurface;
  h.start(surface, { assetId: 'asset-8', id: '91', type: 'tv', season: '1', episode: '8', sourceId: 'local',
    initialResumeTime: 141, onExit() { throw new Error('explicit valid handoff should be used'); },
    onOfflineHandoff(...args) { handedOff.push(args); return true; },
  });
  try {
    assert.equal(launches[0].initialPositionSeconds, 141);
    receive({ assetId: 'asset-8', playbackSessionId: 'offline-player-old-1', state: 'ended' });
    assert.equal(received.length, 0);
    receive({ assetId: 'asset-8', playbackSessionId: launches[0].playbackSessionId, state: 'playing' });
    assert.equal(received.length, 1);
    const result = { ok: true, playbackSessionId: launches[0].playbackSessionId, upNextAssetId: 'asset-9',
      completed: false, naturalCompletion: false, presentation: 'fit' };
    resolve(result);
    resolve(result);
    await h.settle();
    assert.equal(handedOff.length, 1);
    assert.equal(handedOff[0][1].episode, 8);
    assert.equal(handedOff[0][2], 'asset-9');
    assert.equal(received.at(-1).state, 'paused', 'manual handoff does not report natural completion');
  } finally {
    h.dispose();
  }
});

test('Activity verifies the successor both before drawing and after claiming, and only an explicit result enters the route handoff', () => {
  const native = read('apps/mobile/plugins/orion-cinema-webview-native/OrionPlayerActivity.kt');
  const screen = read(route + 'PlayerScreen.tsx');
  assert.match(native, /if \(!verifyOfflineSuccessor\(next\)\) return@execute[\s\S]*buildOfflineUpNext/);
  assert.match(native, /val attempt = upNext\.claim\(naturalEnd\)[\s\S]*?val verified = verifyOfflineSuccessor\(next\)[\s\S]*?upNext\.finish\(attempt, verified && usable\)[\s\S]*?successorAssetId = next\.assetId/);
  assert.match(native, /updateOfflineUpNext\(actualPosition, duration, player\)/);
  assert.match(screen, /onOfflineHandoff=\{holdOfflineHandoff\}/);
  assert.doesNotMatch(screen, /onNaturalCompletion=\{/);
});


test('native Up Next preserves the card surface and keeps the actions outside the measured details scroll area', () => {
  const native = read('apps/mobile/plugins/orion-cinema-webview-native/OrionPlayerActivity.kt');
  const panel = native.slice(native.indexOf('  private fun buildOfflineUpNext('), native.indexOf('  private fun offlinePlaybackAvailable('));
  assert.match(panel, /background = roundedBackground\(panelFillColor, borderColor, 14\)/);
  assert.match(panel, /safeInsetLeft \+ dp\(18\), safeInsetTop \+ dp\(12\),\s*safeInsetRight \+ dp\(18\), safeInsetBottom \+ dp\(12\)/);
  assert.match(panel, /val touchSize = dp\(48\)/);
  assert.match(panel, /addView\(detailsScroll, LinearLayout.LayoutParams\(match, wrap\)\)[\s\S]*?addView\(footer, LinearLayout.LayoutParams\(match, wrap\)\)/);
  assert.match(panel, /availableHeight = .* - footer\.measuredHeight/);
  assert.match(panel, /setOnClickListener \{ cancelOfflineUpNext\(\) \}/);
  assert.match(panel, /setOnClickListener \{ beginOfflineHandoff\(naturalEnd = false\) \}/);
  assert.match(panel, /if \(offlinePromptUsable\(\)\) upNext\.markDrawn\(\)/);
});

test('native Up Next uses contrasting theme colors for its primary action, secondary action, and card copy', () => {
  const load = loader({ react: { createContext: () => ({}) }, 'react-native': {},
    '../services/storageAdapter': {}, '../hooks/useSystemReducedMotion': {} });
  const { ORION_MOBILE_THEMES: presets } = load('apps/mobile/src/context/ThemeContext.tsx');
  const { paletteContrast } = load('apps/mobile/src/features/appearance/customAppearancePalette.ts');
  const native = read('apps/mobile/plugins/orion-cinema-webview-native/OrionPlayerActivity.kt');
  assert.match(native, /foreground\(parseRgbExtra\(EXTRA_THEME_ON_ACCENT, contrastTextColor\(accentColor\)\), accentColor\)/);
  assert.match(native, /buttonBackground\(accentColor, onAccentColor, 10\)/);
  assert.match(native, /glyph\(Glyph.PLAY, 16, onAccentColor\)/);
  assert.match(native, /parseRgbExtra\(EXTRA_THEME_SURFACE, panelFillColor\)/);
  assert.match(native, /buttonBackground\(controlFillColor, cancelColor, 10, strokeColor = cancelBorder\)/);
  const channels = color => color.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  // Model the existing native tint interpolation against each solid surface.
  const readable = (preferred, bg, minimum = 4.5) => {
    const fallback = paletteContrast('#ffffff', bg) >= paletteContrast('#000000', bg) ? '#ffffff' : '#000000';
    for (let step = 0; step <= 20; step++) {
      const candidate = '#' + channels(preferred).map((value, index) => Math.trunc(value +
        (channels(fallback)[index] - value) * (step / 20)).toString(16).padStart(2, '0')).join('');
      if (paletteContrast(candidate, bg) >= minimum) return candidate;
    }
    return fallback;
  };
  assert.equal(presets['projector-silver'].elevated, '#faf8f4');
  for (const id of ['projector-silver', 'midnight-premiere', 'amoled']) {
    const { accent, onAccent, text, textSecondary, elevated, surface } = presets[id];
    const ratios = [[onAccent, accent], [text, surface], [text, elevated], [textSecondary, elevated], [accent, elevated]]
      .map(([foreground, background]) => paletteContrast(readable(foreground, background), background));
    console.log(`${id} modeled contrast (Play Now, Cancel, title, metadata, accent copy): ${ratios.map(ratio => `${ratio.toFixed(2)}:1`).join(", ")}`);
    assert.ok(ratios.every(ratio => ratio >= 4.5), `${id}: ${ratios.join(', ')}`);
  }
});


test('native Up Next places episode metadata before its wrapping title', () => {
  const native = read('apps/mobile/plugins/orion-cinema-webview-native/OrionPlayerActivity.kt');
  const panel = native.slice(native.indexOf('  private fun buildOfflineUpNext('), native.indexOf('  private fun offlinePlaybackAvailable('));
  assert.match(panel, /copy\.addView\(chromeLabel\("UP NEXT", 13f\)[\s\S]*?copy\.addView\(episode, LinearLayout.LayoutParams\(match, wrap\)[\s\S]*?copy\.addView\(title, LinearLayout.LayoutParams\(match, wrap\)/);
  const title = panel.slice(panel.indexOf('val title ='), panel.indexOf('val episode ='));
  assert.match(title, /chromeLabel\(next\.title, 17f\)/);
  assert.match(title, /gravity = Gravity.START/);
  assert.match(title, /setSingleLine\(false\)/);
  assert.doesNotMatch(title, /maxLines|ellipsize|setMaxLines/);
  assert.match(panel, /addView\(detail, FrameLayout.LayoutParams\(match, wrap\)\)/);
});

test('native Up Next applies the tested action weights and measures the Play glyph against the assigned width', () => {
  const native = read('apps/mobile/plugins/orion-cinema-webview-native/OrionPlayerActivity.kt');
  const panel = native.slice(native.indexOf('  private fun buildOfflineUpNext('), native.indexOf('  private fun offlinePlaybackAvailable('));
  assert.match(native, /const val PLAY_WEIGHT = 2\s+const val CANCEL_WEIGHT = 1/);
  assert.match(panel, /actions\.orientation = if \(geometry\.actionsBesideEachOther\) HORIZONTAL else VERTICAL/);
  assert.match(panel, /addView\(play,[^\n]+\)[\s\n]+addView\(cancel,/);
  assert.match(panel, /width = if \(geometry\.actionsBesideEachOther\) 0 else match\s+height = if \(geometry\.actionsBesideEachOther\) match else wrap\s+weight = if \(geometry\.actionsBesideEachOther\) OrionOfflineUpNextLayout\.PLAY_WEIGHT\.toFloat\(\) else 0f/);
  assert.match(panel, /width = play\.layoutParams\.width\s+height = play\.layoutParams\.height\s+weight = if \(geometry\.actionsBesideEachOther\) OrionOfflineUpNextLayout\.CANCEL_WEIGHT\.toFloat\(\) else 0f/);
  assert.match(panel, /val actionGap = dp\(8\)/);
  assert.match(panel, /marginStart = if \(geometry\.actionsBesideEachOther\) actionGap else 0/);
  assert.match(native, /private fun button\(label: String\)[\s\S]*?minHeight = dp\(48\)/);
  assert.match(panel, /val fitsPlayGlyph = geometry\.playWidth >= play\.paddingLeft/);
});
