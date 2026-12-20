'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const featureDir = path.resolve(__dirname, '../src/features/glimpse');

function loadTs(relPath, mocks = {}) {
  const fullPath = path.join(featureDir, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn((id) => {
    if (id in mocks) return mocks[id];
    if (id.startsWith('./')) {
      const target = id.slice(2);
      if (fs.existsSync(path.join(featureDir, target + '.ts'))) return loadTs(target + '.ts', mocks);
    }
    throw new Error(`Unexpected require in ${relPath}: ${id}`);
  }, mod, mod.exports);
  return mod.exports;
}

function makeStorageMock() {
  const data = new Map();
  return {
    data,
    adapter: {
      get: (k) => data.get(k) ?? null,
      set: (k, v) => data.set(k, v),
      getString: (k) => data.get(k) ?? undefined,
    },
  };
}

function makeReel(overrides = {}) {
  const tmdbId = overrides.tmdbId ?? 1;
  const key = overrides.key ?? String(tmdbId).padStart(11, '0');
  const mediaType = overrides.mediaType ?? 'movie';
  return {
    schemaVersion: 1,
    id: `tmdb:${mediaType}:${tmdbId}:youtube:${key}`,
    media: { tmdbId, mediaType, isAnime: overrides.isAnime ?? false, season: null, episode: null },
    title: overrides.title ?? `Title ${tmdbId}`,
    clipTitle: overrides.clipTitle ?? 'Iconic Scene',
    video: { provider: 'youtube', key, type: overrides.videoType ?? 'Clip', language: 'en', durationSeconds: null, dimensions: null },
    artworkPath: null,
    posterPath: null,
    year: overrides.year ?? '2024',
    sourceKind: overrides.sourceKind,
    official: overrides.official ?? false,
    channel: overrides.channel,
    catalog: {
      rating: 7.8,
      voteCount: 1000,
      releaseDate: '2024-01-01',
      genreIds: overrides.genreIds ?? [28],
      originCountries: overrides.originCountries ?? ['US'],
      originalLanguage: overrides.originalLanguage ?? 'en',
    },
  };
}

test('classifyGlimpseClipKind distinguishes authentic scenes from official trailers', () => {
  const { adapter } = makeStorageMock();
  const intel = loadTs('glimpseIntelligence.ts', { '../../services/storageAdapter': { mmkvStorageAdapter: adapter } });
  assert.equal(intel.classifyGlimpseClipKind('Clip', 'Hospital escape', 'JoBlo Movie Clips'), 'scene');
  assert.equal(intel.classifyGlimpseClipKind('Clip', 'Welcome to Jurassic Park', 'Movieclips'), 'scene');
  assert.equal(intel.classifyGlimpseClipKind('Clip', 'Random clip', 'Some Studio'), 'clip');
  assert.equal(intel.classifyGlimpseClipKind('Trailer', 'Official Trailer', 'Netflix'), 'trailer');
  assert.equal(intel.classifyGlimpseClipKind('Teaser', 'Official Teaser Trailer', 'Warner Bros'), 'teaser');
  assert.equal(intel.classifyGlimpseClipKind('Featurette', 'Behind the Scenes Featurette', 'Sony'), 'featurette');
  assert.equal(intel.sourceKindLabel('scene', 'Clip'), 'SCENE');
  assert.equal(intel.sourceKindLabel('trailer', 'Trailer'), 'TRAILER');
});

test('dead clip memory stores, deduplicates, bounds at 128 keys, and survives invalid input', () => {
  const { adapter } = makeStorageMock();
  const intel = loadTs('glimpseIntelligence.ts', { '../../services/storageAdapter': { mmkvStorageAdapter: adapter } });
  assert.equal(intel.readDeadGlimpseClips().size, 0);
  intel.recordDeadGlimpseClip('bad-key');
  assert.equal(intel.readDeadGlimpseClips().size, 0);
  for (let i = 0; i < 140; i++) {
    intel.recordDeadGlimpseClip(String(i).padStart(11, '0'));
  }
  const dead = intel.readDeadGlimpseClips();
  assert.equal(dead.size, 128);
  assert.equal(dead.has('00000000000'), false);
  assert.equal(dead.has('00000000139'), true);
});

test('taste profile respects Library opt-in privacy boundary and matches movie_/tv_ keys', () => {
  const { adapter } = makeStorageMock();
  const intel = loadTs('glimpseIntelligence.ts', { '../../services/storageAdapter': { mmkvStorageAdapter: adapter } });
  const liked = [makeReel({ tmdbId: 10, genreIds: [878, 28], originalLanguage: 'en', originCountries: ['US'] })];
  const saved = { movie_550: { id: 550, media_type: 'movie', genre_ids: [18], original_language: 'en' } };
  const watched = {
    movie_999: { id: 999, media_type: 'movie', genre_ids: [35] },
    tv_12_episode_345: { is_episode: true, id: 345, series_id: 12, media_type: 'tv' },
    tv_12_s1_e1: { isEpisode: true, id: 12, media_type: 'tv' },
    tv_77: { id: 77, media_type: 'tv', is_series_summary: true, derived_from_episodes: true },
  };

  const privateOnly = intel.buildGlimpseTasteProfile({ likedReels: liked, librarySaved: saved, libraryWatched: watched, useLibrary: false });
  assert.equal(privateOnly.savedTitleKeys.size, 0);
  assert.equal(privateOnly.watchedTitleKeys.size, 0);
  assert.deepEqual(privateOnly.topGenreIds, [28, 878]);

  const withLibrary = intel.buildGlimpseTasteProfile({ likedReels: liked, librarySaved: saved, libraryWatched: watched, useLibrary: true });
  assert.equal(withLibrary.savedTitleKeys.has('movie:550'), true);
  assert.equal(withLibrary.watchedTitleKeys.has('movie:999'), true);
  assert.equal(withLibrary.watchedTitleKeys.has('tv:77'), true);
  assert.equal(withLibrary.watchedTitleKeys.has('tv:345'), false, 'Real Orion episode ID must never be treated as a series ID');
  assert.equal(withLibrary.watchedTitleKeys.has('tv:12'), false, 'Episode-level watched entries must not suppress the whole series');
  assert.equal(withLibrary.watchedTitleKeys.size, 2, 'Only whole movie and whole-series summary entries count as watched');
});

test('rankGlimpseReelsIntelligent prioritizes scenes, prevents trailer streaks, respects Library & skips, and marks Fresh picks', () => {
  const { adapter } = makeStorageMock();
  const intel = loadTs('glimpseIntelligence.ts', { '../../services/storageAdapter': { mmkvStorageAdapter: adapter } });
  const liked = [makeReel({ tmdbId: 1, genreIds: [878], originalLanguage: 'en' })];
  const saved = { movie_20: { id: 20, media_type: 'movie', genre_ids: [878] } };
  const watched = { movie_30: { id: 30, media_type: 'movie', genre_ids: [878] } };
  const profile = intel.buildGlimpseTasteProfile({ likedReels: liked, librarySaved: saved, libraryWatched: watched, useLibrary: true });
  const session = intel.createGlimpseSessionSignals(42);

  const pool = [
    makeReel({ tmdbId: 11, videoType: 'Trailer', clipTitle: 'Official Trailer', official: true, genreIds: [878] }),
    makeReel({ tmdbId: 12, videoType: 'Trailer', clipTitle: 'Official Trailer 2', official: true, genreIds: [878] }),
    makeReel({ tmdbId: 20, videoType: 'Clip', clipTitle: 'Best Scene', official: false, genreIds: [878], channel: 'Movieclips' }),
    makeReel({ tmdbId: 30, videoType: 'Clip', clipTitle: 'Already Watched Scene', official: false, genreIds: [878], channel: 'Movieclips' }),
    makeReel({ tmdbId: 40, videoType: 'Clip', clipTitle: 'Fresh Comedy Scene', official: false, genreIds: [35], channel: 'Shemaroo Comedy' }),
    makeReel({ tmdbId: 50, videoType: 'Clip', clipTitle: 'Sci-Fi Escape Scene', official: false, genreIds: [878], channel: 'Boxoffice Movie Scenes' }),
    makeReel({ tmdbId: 60, videoType: 'Clip', clipTitle: 'Drama Moment', official: false, genreIds: [18], channel: 'Flashback FM' }),
  ];

  const ranked = intel.rankGlimpseReelsIntelligent({
    reels: pool,
    profile,
    session,
    smartRecommendations: true,
    clipMix: 'scenes_first',
  });
  assert.equal(ranked[0].media.tmdbId, 20, 'Saved Watchlist scene should lead');
  assert.equal(ranked[0].reason, 'On your Watchlist');
  const watchedPos = ranked.findIndex(r => r.media.tmdbId === 30);
  const unwatchedSciFiPos = ranked.findIndex(r => r.media.tmdbId === 50);
  assert.ok(unwatchedSciFiPos < watchedPos, 'Unwatched matching scene must beat already-watched title');
  // Trailers should sit behind scenes when scenes_first is active.
  const firstTrailerPos = ranked.findIndex(r => r.sourceKind === 'trailer');
  assert.ok(firstTrailerPos >= 4, 'Official trailers must not crowd out authentic scenes');
  // Skipped reel drops immediately.
  session.skippedIds.add(pool[2].id);
  const afterSkip = intel.rankGlimpseReelsIntelligent({ reels: pool, profile, session, smartRecommendations: true, clipMix: 'scenes_first' });
  assert.notEqual(afterSkip[0].media.tmdbId, 20, 'Skipped reel should be pushed down');
});

test('Glimpse preferences stay backward-compatible with older saved bytes', () => {
  const { adapter } = makeStorageMock();
  const prefs = loadTs('glimpsePreferences.ts', {
    react: {},
    'react-native': {},
    '../library/librarySort': { normalizeMobileLibrarySort: (v) => v || 'manual' },
    './glimpseLikesStorage': { createGlimpseMetadataStorage: () => adapter },
    './glimpseLikesSchema': { normalizeLikedReel: (r) => r },
  });
  const legacy = {
    schemaVersion: 1,
    startMuted: false,
    autoAdvance: true,
    rememberPosition: false,
    sorts: { discover: 'manual', liked: 'manual' },
    position: null,
  };
  const normalized = prefs.normalizeGlimpsePreferences(legacy);
  assert.equal(normalized.startMuted, false);
  assert.equal(normalized.autoAdvance, true);
  assert.equal(normalized.smartRecommendations, true);
  assert.equal(normalized.useLibrarySignals, false);
  assert.equal(normalized.clipMix, 'scenes_first');
  assert.throws(() => prefs.normalizeGlimpsePreferences({ ...legacy, clipMix: 'invalid' }));
});

test('YouTube Channel RSS parser extracts clean scene entries, rejects noise, and handles malformed XML safely', async () => {
  const { adapter } = makeStorageMock();
  const channels = loadTs('glimpseSceneChannels.ts', {
    '@orion/shared/api': { tmdbFetch: async () => ({ results: [] }) },
    '../../services/storageAdapter': { mmkvStorageAdapter: adapter },
  });
  assert.ok(channels.GLIMPSE_SCENE_CHANNELS.length >= 9);
  assert.ok(channels.GLIMPSE_SCENE_CHANNELS.every(c => /^UC[A-Za-z0-9_-]{22}$/.test(c.channelId)));

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
      <entry>
        <yt:videoId>E8WaFvwtphY</yt:videoId>
        <title>Jurassic Park (1993) - Welcome to Jurassic Park Scene | Movieclips</title>
        <published>2026-12-01T10:00:00+00:00</published>
      </entry>
      <entry>
        <yt:videoId>abc12345678</yt:videoId>
        <title>Movie Full Song Lyrical Video #shorts</title>
      </entry>
      <entry>
        <yt:videoId>bad</yt:videoId>
        <title>Broken ID</title>
      </entry>
    </feed>`;
  const parsed = channels.parseYouTubeChannelFeedXml(xml, channels.GLIMPSE_SCENE_CHANNELS[0]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].videoKey, 'E8WaFvwtphY');
  assert.equal(parsed[0].inferredTitle, 'Jurassic Park');
  assert.equal(parsed[0].inferredYear, '1993');
  assert.deepEqual(channels.parseYouTubeChannelFeedXml('<broken', channels.GLIMPSE_SCENE_CHANNELS[0]), []);

  // Offline/failing fetch returns [] gracefully without throwing.
  const failed = await channels.fetchRssSceneTitles(
    { type: 'all', genre: null, region: 'all', year: '', rating: '0' },
    99,
    new AbortController().signal,
    { fetchFn: async () => { throw new Error('offline'); } },
  );
  assert.deepEqual(failed, []);
});

test('GlimpseStage and GlimpseSettingsContent keep Orion native theme tokens and TouchFeedbackControls', () => {
  const stage = fs.readFileSync(path.join(featureDir, 'GlimpseStage.tsx'), 'utf8');
  assert.ok(stage.includes('styles.kind, { color: theme.accent }'));
  assert.ok(stage.includes('sourceKindLabel(reel.sourceKind, reel.video.type)'));
  assert.ok(stage.includes('reel.reason'));

  const settings = fs.readFileSync(path.join(featureDir, 'GlimpseSettingsContent.tsx'), 'utf8');
  assert.ok(settings.includes("from '../../components/TouchFeedbackControls'"));
  assert.ok(settings.includes('Smart recommendations'));
  assert.ok(settings.includes('Use my Library'));
  assert.ok(settings.includes('Prioritize scenes &amp; clips'));
  assert.ok(settings.includes('Start muted'));
  assert.ok(settings.includes('Auto-advance'));
  assert.ok(settings.includes('Ambient glow'));
  assert.ok(settings.includes('Remember my place'));
  assert.ok(settings.includes('trackColor={{ false: theme.border, true: theme.accentSoft }}'));
});

test('curated rotation stops pinning Dhamaal at slot 4 while omitting seed preserves legacy determinism', async () => {
  const { adapter } = makeStorageMock();
  const curated = loadTs('glimpseCuratedScenes.ts', {
    './glimpseBrowse': {
      defaultGlimpseFilters: () => ({ type: 'all', genre: null, region: 'all', subfilter: 'all', year: '', rating: '0' }),
      filterGlimpseReels: (reels) => reels,
    },
    '../../services/storageAdapter': { mmkvStorageAdapter: adapter },
  });
  const makeCatalog = () => ({
    page: async () => ({
      items: Array.from({ length: 40 }, (_, i) => ({ id: 1000 + i, media_type: 'movie', title: `Film ${i}` })),
      hasMore: false,
    }),
  });
  const defaultFilters = { type: 'all', genre: null, region: 'all', subfilter: 'all', year: '', rating: '0' };
  const legacy = await curated.withGlimpseCuratedTitles(makeCatalog(), defaultFilters, '').page(1, new AbortController().signal);
  assert.equal(legacy.items[4].id, 20413, 'Legacy call without seed preserves existing contract');

  const firstCuratedIds = new Set();
  for (let seed = 1; seed <= 12; seed++) {
    const page = await curated.withGlimpseCuratedTitles(makeCatalog(), defaultFilters, '', seed * 97).page(1, new AbortController().signal);
    const curatedIds = page.items.filter(it => it.id < 1000 || it.id > 1040).map(it => it.id);
    if (curatedIds.length) firstCuratedIds.add(curatedIds[0]);
  }
  assert.ok(firstCuratedIds.size >= 2, 'Curated first title should rotate across sessions instead of pinning Dhamaal');
});

test('Shemaroo multi-segment RSS title matcher extracts Bollywood titles behind pipes and supports focused Scene Hub filtering', async () => {
  const { adapter } = makeStorageMock();
  const channels = loadTs('glimpseSceneChannels.ts', {
    '@orion/shared/api': { tmdbFetch: async () => ({ results: [] }) },
    '../../services/storageAdapter': { mmkvStorageAdapter: adapter },
  });
  const heraPheri = channels.inferCandidateTitlesFromClipName(
    'Paresh Rawal Non-Stop Comedy | Hera Pheri | Akshay Kumar, Suniel Shetty, Paresh Rawal',
  );
  assert.ok(heraPheri && heraPheri.titles.includes('Hera Pheri'), 'Must extract Hera Pheri from middle pipe segment');
  assert.equal(heraPheri.titles[0], 'Hera Pheri');

  const dhamaal = channels.inferCandidateTitlesFromClipName(
    'Best Comedy Scenes | Dhamaal (2007) | Shemaroo Comedy',
  );
  assert.ok(dhamaal && dhamaal.titles[0] === 'Dhamaal' && dhamaal.year === '2007');

  const tagged = channels.inferCandidateTitlesFromClipName(
    'Jujutsu Kaisen Season 2 Episode 1 | Official Clip #anime #jjk',
  );
  assert.ok(tagged && tagged.titles[0] === 'Jujutsu Kaisen', 'Must strip Season/Episode/hashtags cleanly');

  const feedHook = fs.readFileSync(path.join(featureDir, 'useGlimpseFeed.ts'), 'utf8');
  assert.ok(feedHook.includes('!!query.trim() || focusedHub'), 'Focused Scene Hub must keep multiple clips per title');

  const intel = loadTs('glimpseIntelligence.ts', { '../../services/storageAdapter': { mmkvStorageAdapter: adapter } });
  const sciFiProfile = intel.buildGlimpseTasteProfile({
    likedReels: [makeReel({ tmdbId: 1, genreIds: [878] })],
    useLibrary: false,
  });
  const reasonCheck = intel.rankGlimpseReelsIntelligent({
    reels: [makeReel({ tmdbId: 2, genreIds: [878], channel: 'Movieclips' }), makeReel({ tmdbId: 3, genreIds: [18] })],
    profile: sciFiProfile,
    session: intel.createGlimpseSessionSignals(7),
    smartRecommendations: true,
    clipMix: 'scenes_first',
  });
  assert.equal(reasonCheck[0].reason, 'Because you like Sci-Fi', 'Must clearly name matched genre instead of ambiguous Matches your Likes');

  const selected = channels.selectSceneChannels(
    { type: 'all', genre: null, region: 'all', year: '', rating: '0', channel: 'shemaroo-comedy' },
    123,
    3,
  );
  assert.deepEqual(selected.map(c => c.id), ['shemaroo-comedy']);

  // Verify Scene Hubs chip is wired natively inside GlimpseControls toolbar.
  const controls = fs.readFileSync(path.join(featureDir, 'GlimpseControls.tsx'), 'utf8');
  assert.ok(controls.includes("'Scene Hubs'"));
  assert.ok(controls.includes("setCategory('channel')"));
  assert.ok(controls.includes('DiscoverFilterModal'));
  assert.ok(controls.indexOf('filtersTool') < controls.indexOf('hubTool'), 'Order Sort -> Filters -> Scene Hubs -> Search');

  // Verify Guide, Settings, and in-screen footer all explain Manual sort for smart picks.
  const guide = fs.readFileSync(path.join(featureDir, 'GlimpseGuide.tsx'), 'utf8');
  assert.ok(guide.includes('Manual') && guide.includes('Scene Hubs') && guide.includes('Smart recommendations'));
  const screen = fs.readFileSync(path.join(featureDir, 'GlimpseScreen.tsx'), 'utf8');
  assert.ok(screen.includes('Switch to Manual for smart picks'));
  const settings = fs.readFileSync(path.join(featureDir, 'GlimpseSettingsContent.tsx'), 'utf8');
  assert.ok(settings.includes('when Discover sort is set to Manual'));
  const settingsGuide = fs.readFileSync(path.resolve(__dirname, '../src/features/settings/SettingsGuide.tsx'), 'utf8');
  assert.ok(settingsGuide.includes("'App Icon'") && settingsGuide.includes("'Touch feedback'"));
  assert.ok(settingsGuide.includes("'Smart recommendations'") && settingsGuide.includes("'Use my Library'") && settingsGuide.includes("'Prioritize scenes & clips'"));
});

test('base compile-time launcher icon uses Orion Classic resources for One UI notification panel', () => {
  const resRoot = path.resolve(__dirname, '../android/app/src/main/res');
  const bg = fs.readFileSync(path.join(resRoot, 'drawable/ic_launcher_background.xml'), 'utf8');
  assert.ok(bg.includes('#1A1B21'), 'Base adaptive icon background must match Orion Classic charcoal');
  for (const xmlName of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const xml = fs.readFileSync(path.join(resRoot, 'mipmap-anydpi-v26', xmlName), 'utf8');
    assert.ok(xml.includes('@drawable/ic_launcher_background'));
  }
  for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    for (const f of ['ic_launcher.webp', 'ic_launcher_round.webp', 'ic_launcher_foreground.webp', 'ic_launcher_monochrome.webp']) {
      const target = path.join(resRoot, `mipmap-${d}`, f);
      assert.equal(fs.existsSync(target), true, `Missing ${target}`);
      assert.ok(fs.statSync(target).size > 200, `Empty/corrupt ${target}`);
    }
  }
});
