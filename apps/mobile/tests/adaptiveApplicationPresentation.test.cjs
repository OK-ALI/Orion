'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { loader, read } = require('./helpers/animeModules.cjs');
const { hookHarness } = require('./helpers/playerHookHarness.cjs');
const noop = () => {};
const themeSource = 'apps/mobile/src/context/ThemeContext.tsx';
const appearance = 'apps/mobile/src/features/appearance/';
const pure = loader({ react: { createContext: () => ({}) }, 'react-native': {},
  '../services/storageAdapter': {}, '../hooks/useSystemReducedMotion': {} });
const themeModule = pure(themeSource);
const { compositePaletteColor, inheritedCustomPalette, paletteContrast } = pure(appearance + 'customAppearancePalette.ts');
const { ARCTIC_BLUE_THEME, ORION_MOBILE_THEMES: historical, resolvePalette, resolveCustomProfile, resolveAppliedAppearancePalette } = themeModule;
const presetIds = Object.keys(historical);
const roles = inheritedCustomPalette();

function choices(light = {}, dark = {}, rendering = 'adaptive') {
  return { manualTheme: 'custom', lightTheme: 'custom-light', darkTheme: 'custom', followSystem: true,
    custom: { light: { ...roles, ...light }, dark: { colors: { ...roles, ...dark }, rendering } } };
}

const colors = [choices({ accent: '#FFFF00', text: '#000000' }, { accent: '#FBE288', text: '#FFFFFF' }),
  choices({ accent: '#001408', background: '#777777', surface: '#888888' },
    { accent: '#08001B', background: '#747474', surface: '#383838' }),
  choices({ accent: '#FF0090', background: '#F8F1DC', surface: '#EDDBDB', border: '#FFFFFF' },
    { accent: '#00FF00', background: '#191522', surface: '#24162C', border: '#000000' })];
const adaptiveCases = colors.flatMap(advancedAppearanceChoices =>
  ['custom-light', 'custom'].map(effectiveAppearanceThemeId => ({
    theme: resolveAppliedAppearancePalette(effectiveAppearanceThemeId, advancedAppearanceChoices),
    effectiveAppearanceThemeId, advancedAppearanceChoices, preferences: { reducedMotion: true },
    systemReducedMotion: true,
  })));
adaptiveCases.push({ theme: ARCTIC_BLUE_THEME, effectiveAppearanceThemeId: 'arctic-blue',
  advancedAppearanceChoices: choices({}, {}, 'legacy'), preferences: { reducedMotion: true }, systemReducedMotion: true });
const legacyCases = [...presetIds.map(id => ({ theme: historical[id], effectiveAppearanceThemeId: id })),
  { theme: resolvePalette('custom', '#FFFF00'), effectiveAppearanceThemeId: 'custom' }]
  .map(entry => ({ ...entry, advancedAppearanceChoices: choices({}, {}, 'legacy'),
    preferences: { reducedMotion: true }, systemReducedMotion: true }));

const node = (type, props = {}) => ({ type, props });
const runtime = { jsx: node, jsxs: node, Fragment: 'Fragment' };
function descendants(root) {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap(descendants);
  return [root, ...descendants(root.props?.children)];
}
function withText(tree, text) {
  const hit = descendants(tree).find(item => item.type === 'Text' &&
    (item.props.children === text || (Array.isArray(item.props.children) && item.props.children.join('') === text)));
  assert.ok(hit, text);
  return hit;
}
function flat(style) {
  return Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : style || {};
}
function contrast(foreground, background, threshold) {
  assert.ok(paletteContrast(foreground, background) >= threshold,
    `${foreground} on ${background} must reach ${threshold}:1`);
}
const sharedStubs = {
  'react/jsx-runtime': runtime,
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 20, bottom: 24, left: 0, right: 0 }) },
  '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-blur': { BlurView: 'BlurView' },
  'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
  '@orion/shared/api': { imgUrl: (uri, size) => `${size}:${uri}` },
};

function component(look, name, extra = {}) {
  const h = hookHarness();
  const rn = {
    StyleSheet: { create: x => x, hairlineWidth: 0.33, absoluteFill: { position: 'absolute', top: 0, bottom: 0, right: 0, left: 0 } },
    useWindowDimensions: () => extra.dimensions || { width: 390, height: 840 },
    Dimensions: { get: () => ({ width: 390 }) },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: noop }) },
    Keyboard: { addListener: () => ({ remove: noop }) },
    AccessibilityInfo: { setAccessibilityFocus: noop },
    Animated: { Value: class { setValue() {} }, View: 'AnimatedView' },
    Platform: { OS: 'android' },
    ...Object.fromEntries(['View', 'Text', 'ImageBackground', 'Pressable', 'FlatList', 'Modal', 'ScrollView',
      'ActivityIndicator', 'Image'].map(key => [key, key])),
  };
  const loaded = loader({
    ...sharedStubs, react: h.react,
    '../context/ThemeContext': { useOrionTheme: () => look, ORION_MOBILE_THEMES: historical },
    '../context/LibraryContext': { useLibraryVisual: () => ({ isSaved: extra.isSaved || (() => false), toggleSave: extra.toggleSave || noop }) },
    'react-native': rn,
    'expo-router': { usePathname: () => extra.pathname || '/', useRouter: () => extra.router || {} },
    '../context/NetworkContext': { useNetworkStatus: () => ({ remoteReady: true }) },
    ...extra.mocks,
  })(`apps/mobile/src/components/${name}.tsx`);
  return { h, render: loaded[name] };
}

function mountHero(context, actions = {}) {
  let h;
  const react = new Proxy({}, { get: (_, name) => h.react[name] });
  const outer = component(context, 'HeroBillboard', { ...actions, mocks: { ...actions.mocks, react } });
  h = outer.h;
  const item = { id: 1, media_type: 'movie', title: actions.title || 'Fixture', overview: 'Overview',
    backdrop_path: '/bright.jpg', vote_average: 8, release_date: '2024-01-07' };
  h.start(outer.render, { items: [item], onPlay: actions.play, onPress: actions.detail, onInfo: actions.info });
  const list = descendants(h.result).find(x => x.type === 'FlatList');
  const slide = list.props.renderItem({ item: list.props.data[0] });
  h.dispose();
  h = hookHarness();
  h.start(slide.type, slide.props);
  return h;
}

function hero(context, actions = {}) {
  const h = mountHero(context, actions);
  const tree = h.result;
  h.dispose();
  return tree;
}

test('Hero media copy and glass actions contrast on black and white artwork while Play keeps the accent pair', () => {
  for (const look of adaptiveCases.filter(look => look.theme.id !== 'arctic-blue')) {
    const tree = hero(look);
    const scrim = descendants(tree).find(x => flat(x.props.style).backgroundColor === 'rgba(0,0,0,0.72)');
    assert.ok(scrim);
    assert.equal(scrim.props.pointerEvents, 'none');
    for (const artwork of ['#000000', '#FFFFFF']) {
      const backing = compositePaletteColor(flat(scrim.props.style).backgroundColor, artwork);
      for (const text of ['SPOTLIGHT · MOVIE', 'Fixture', '8.0', '2024', 'Overview', 'My List', 'More Info']) {
        const { color, opacity = 1 } = flat(withText(tree, text).props.style);
        const foreground = opacity === 1 ? color : compositePaletteColor(`rgba(255,255,255,${opacity})`, backing);
        contrast(foreground, backing, 4.5);
      }
    }
    contrast(flat(withText(tree, 'Play').props.style).color, look.theme.accent, 4.5);
    assert.equal(descendants(tree).filter(x => x.type === 'LinearGradient').length, 3);
    assert.equal(flat(descendants(tree).find(x => x.type === 'Pressable' &&
      descendants(x.props.children).some(n => n.type === 'Text' && n.props.children === 'Play') &&
      typeof x.props.style === 'function').props.style({ pressed: true })).opacity, 1);
  }
});

test('Arctic Spotlight feathers the artwork while keeping readable copy and lighter actions on extremes', () => {
  const look = adaptiveCases.at(-1);
  const title = 'A very long title that needs a second line on a narrow, scaled screen';
  const tree = hero(look, { title });
  const backing = descendants(tree).find(n => flat(n.props.style).backgroundColor === 'rgba(0,0,0,0.62)');
  const feather = descendants(tree).find(n => n.props.children?.includes?.(backing));
  assert.ok(feather);
  assert.equal(feather.props.pointerEvents, 'none');
  assert.equal(flat(feather.props.style).borderRadius, undefined);
  assert.equal(flat(feather.props.style).left, -18);
  const fades = descendants(feather).filter(n => n.type === 'LinearGradient');
  assert.deepEqual(fades.map(n => n.props.colors), [
    ['rgba(0,0,0,0)', flat(backing.props.style).backgroundColor],
    [flat(backing.props.style).backgroundColor, 'rgba(0,0,0,0)'],
  ]);
  assert.equal(withText(tree, title).props.numberOfLines, 2);
  assert.equal(withText(tree, 'Overview').props.numberOfLines, 2);
  assert.equal(flat(withText(tree, 'Overview').props.style).maxHeight, undefined);
  const controlRow = descendants(tree).find(n => flat(n.props.style).flexWrap === 'wrap');
  assert.ok(controlRow);
  for (const artwork of ['#000000', '#FFFFFF']) {
    const tint = compositePaletteColor(flat(backing.props.style).backgroundColor, artwork);
    for (const label of ['SPOTLIGHT · MOVIE', title, '2024', 'Overview']) {
      const { color, opacity = 1 } = flat(withText(tree, label).props.style);
      contrast(opacity === 1 ? color : compositePaletteColor(`rgba(255,255,255,${opacity})`, tint), tint, 4.5);
    }
    const rating = descendants(tree).find(n => n.props.children?.some?.(x => x?.props?.name === 'star'));
    const ratingFill = compositePaletteColor(flat(rating.props.style).backgroundColor, tint);
    contrast(flat(withText(rating, '8.0').props.style).color, ratingFill, 4.5);
    contrast(descendants(rating).find(n => n.props.name === 'star').props.color, ratingFill, 3);
    for (const action of controlRow.props.children) {
      assert.equal(flat(action.props.style({ pressed: true })).opacity, 1);
      const secondary = flat(action.props.style({ pressed: false })).backgroundColor;
      const fill = secondary ?? look.theme.accent;
      assert.equal(descendants(action).some(n => n.type === 'BlurView'), false);
      if (secondary) contrast(fill, tint, 3);
      else {
        const boundary = descendants(action).find(n => flat(n.props.style).borderWidth === 1);
        assert.ok(boundary);
        contrast(flat(boundary.props.style).borderColor, tint, 3);
        contrast(flat(boundary.props.style).borderColor, fill, 3);
      }
      for (const child of descendants(action)) {
        if (child.type === 'Text') contrast(flat(child.props.style).color, fill, 4.5);
        if (child.type === 'Ionicons') contrast(child.props.color, fill, 3);
      }
    }
  }
  const layout = component(look, 'HeroBillboard', { dimensions: { width: 320, height: 650, fontScale: 2 } });
  layout.h.start(layout.render, { items: [{ id: 1 }] });
  assert.ok(flat(layout.h.result.props.style).height > 380);
  layout.h.dispose();
});

test('Arctic Spotlight secondary surfaces keep text, icons and keyboard focus legible at narrow 130% scaling', async () => {
  const look = adaptiveCases.at(-1);
  const h = mountHero(look, { isSaved: () => true, dimensions: { width: 320, height: 650, fontScale: 1.3 } });
  const action = label => descendants(h.result).find(n => n.type === 'Pressable' && n.props.accessibilityRole === 'button' &&
    descendants(n).some(child => child.type === 'Text' && child.props.children === label));
  const focus = button => descendants(button).find(n => flat(n.props.style).borderWidth === 2);
  try {
    for (const label of ['In My List', 'More Info']) {
      action(label).props.onFocus();
      await h.settle();
      const button = action(label);
      const outline = focus(button);
      assert.ok(outline);
      assert.equal(outline.props.pointerEvents, 'none');
      assert.equal(outline.props.accessible, false);
      assert.equal(focus(action(label === 'In My List' ? 'More Info' : 'In My List')), undefined);
      const normal = flat(button.props.style({ pressed: false }));
      const pressed = flat(button.props.style({ pressed: true }));
      assert.equal(normal.backgroundColor, look.theme.surface);
      assert.notEqual(pressed.backgroundColor, normal.backgroundColor);
      assert.equal(pressed.opacity, 1);
      assert.deepEqual(pressed.transform, [{ scale: 0.98 }]);
      assert.equal(withText(button, label).props.allowFontScaling, undefined);
      const icon = descendants(button).find(n => n.type === 'Ionicons');
      assert.equal(icon.props.name, label === 'In My List' ? 'checkmark' : 'information-circle-outline');
      for (const style of [normal, pressed]) for (const art of ['#000000', '#FFFFFF']) {
        const fill = compositePaletteColor(style.backgroundColor, art);
        assert.equal(fill, style.backgroundColor);
        contrast(flat(withText(button, label).props.style).color, fill, 4.5);
        contrast(icon.props.color, fill, 3);
        contrast(flat(outline.props.style).borderColor, fill, 3);
      }
      button.props.onBlur();
      await h.settle();
      assert.equal(focus(action(label)), undefined);
    }
    const play = descendants(h.result).find(n => n.type === 'Pressable' && typeof n.props.style === 'function' &&
      descendants(n).some(child => child.type === 'Text' && child.props.children === 'Play'));
    assert.equal(play.props.onFocus, undefined);
    assert.ok(descendants(play).some(n => flat(n.props.style).backgroundColor === look.theme.accent));
    assert.equal(flat(withText(play, 'Play').props.style).color, look.theme.onAccent);
  } finally { h.dispose(); }
});

test('Hero adaptive media scrim does not change playback, My List, info, or artwork actions', () => {
  const calls = [];
  const tree = hero(adaptiveCases.at(-1), {
    play: () => calls.push('play'), detail: () => calls.push('detail'),
    info: () => calls.push('info'), toggleSave: () => calls.push('save'),
  });
  for (const button of descendants(tree).filter(x => x.type === 'Pressable')) button.props.onPress({ stopPropagation: noop });
  assert.deepEqual(calls, ['detail', 'play', 'save', 'info']);
  assert.equal(descendants(tree).find(x => x.type === 'ImageBackground').props.source.uri, 'original:/bright.jpg');
});

test('Historical Hero, Search, and dialog retain their existing styles for every preset and a legacy saved accent', () => {
  for (const look of legacyCases) {
    const tree = hero(look);
    assert.equal(flat(withText(tree, 'Fixture').props.style).color, look.theme.onAccent);
    assert.equal(flat(withText(tree, 'SPOTLIGHT · MOVIE').props.style).color, look.theme.accent);
    assert.equal(descendants(tree).filter(x => flat(x.props.style).backgroundColor === 'rgba(0,0,0,0.72)').length, 0);
    const secondary = descendants(tree).filter(n => n.type === 'BlurView' && n.props.intensity === 80);
    assert.equal(secondary.length, 2);
    for (const surface of secondary) {
      assert.equal(surface.props.tint, 'dark');
      assert.equal(flat(surface.props.style).backgroundColor, look.theme.mediaScrim);
    }
    const search = component(look, 'GlobalSearchShortcut');
    search.h.start(search.render, {});
    assert.ok(descendants(search.h.result).some(x => x.type === 'BlurView'));
    search.h.dispose();
    const dialog = component(look, 'OrionDialog');
    dialog.h.start(dialog.render, { visible: true, title: 'Confirm', actions: [{ role: 'destructive', label: 'Remove', onPress: noop }], onDismiss: noop });
    assert.equal(flat(withText(dialog.h.result, 'Remove').props.style).color, look.theme.onAccent);
    dialog.h.dispose();
  }
});

test('Floating Search chooses an opaque readable backing and preserves position, accessibility and navigation', () => {
  for (const look of adaptiveCases) for (const pathname of ['/', '/discover']) {
    const calls = [];
    const search = component(look, 'GlobalSearchShortcut', { pathname, router: {
      push: args => calls.push(['push', args]), setParams: args => calls.push(['params', args]),
    } });
    search.h.start(search.render, {});
    const action = descendants(search.h.result).find(x => x.type === 'Pressable');
    const icon = descendants(action).find(x => x.type === 'Ionicons');
    for (const pressed of [false, true]) {
      const style = flat(action.props.style({ pressed }));
      assert.equal(style.backgroundColor, look.theme.surface);
      assert.match(style.backgroundColor, /^#[0-9a-f]{6}$/i);
      assert.equal(style.opacity, 1);
      contrast(icon.props.color, style.backgroundColor, 3);
      contrast(compositePaletteColor(style.borderColor, style.backgroundColor), style.backgroundColor, 3);
      assert.equal(style.width, 46);
    }
    assert.equal(action.props.accessibilityLabel, 'Search Orion');
    assert.equal(action.props.accessibilityHint, 'Opens Discover and focuses search');
    assert.equal(action.props.accessibilityRole, 'button');
    assert.equal(flat(search.h.result.props.style).bottom, 42);
    action.props.onPress();
    assert.equal(calls[0][0], pathname === '/discover' ? 'params' : 'push');
    if (pathname === '/') assert.equal(calls[0][1].pathname, '/discover');
    assert.match((calls[0][1].params || calls[0][1]).focusSearch, /^\d+$/);
    search.h.dispose();
  }
});

test('Dialog uses readable Primary and Danger pairs, a thick focus outline, and semantic disabled state', async () => {
  for (const look of adaptiveCases) {
    const calls = [];
    const dialog = component(look, 'OrionDialog');
    dialog.h.start(dialog.render, { visible: true, title: 'Confirm',
      actions: [{ label: 'Keep', role: 'primary', onPress: () => calls.push('keep') },
        { label: 'Remove', role: 'destructive', onPress: () => calls.push('remove') },
        { label: 'Cancel', role: 'cancel', onPress: noop },
        { label: 'Unavailable', disabled: true, onPress: noop }],
      onDismiss: () => calls.push('dismiss'),
    });
    const get = label => descendants(dialog.h.result).find(x => x.props.accessibilityLabel === label);
    for (const [name, fill] of [['Keep', look.theme.accent], ['Remove', look.theme.danger]]) {
      const before = get(name);
      assert.equal(flat(before.props.style({ pressed: false })).backgroundColor, fill);
      contrast(flat(withText(before, name).props.style).color, fill, 4.5);
      before.props.onFocus();
      await dialog.h.settle();
      const active = flat(get(name).props.style({ pressed: true }));
      assert.equal(active.borderWidth, 2);
      assert.equal(active.opacity, 1);
      contrast(active.borderColor, fill, 3);
      get(name).props.onBlur();
      await dialog.h.settle();
      assert.equal(flat(get(name).props.style({ pressed: false })).borderWidth, 1);
      get(name).props.onPress();
    }
    const idleCancel = flat(get('Cancel').props.style({ pressed: false }));
    assert.equal(idleCancel.borderColor, look.theme.id === 'arctic-blue' ? decorativeArcticEdge : look.theme.border);
    contrast(flat(withText(get('Cancel'), 'Cancel').props.style).color, idleCancel.backgroundColor, 4.5);
    assert.equal(flat(get('Cancel').props.style({ pressed: true })).borderColor, look.theme.border);
    get('Cancel').props.onFocus();
    await dialog.h.settle();
    contrast(flat(get('Cancel').props.style({ pressed: false })).borderColor, idleCancel.backgroundColor, 3);
    assert.equal(get('Unavailable').props.disabled, true);
    assert.equal(flat(get('Unavailable').props.style({ pressed: false })).borderColor, look.theme.border);
    assert.deepEqual(get('Unavailable').props.accessibilityState, { disabled: true });
    assert.equal(flat(get('Unavailable').props.style({ pressed: false })).borderStyle, 'dashed');
    contrast(flat(withText(get('Unavailable'), 'Unavailable').props.style).color, look.theme.surface, 4.5);
    assert.equal(new Set([look.theme.success, look.theme.warning, look.theme.danger]).size, 3);
    dialog.h.result.props.onRequestClose();
    assert.deepEqual(calls, ['keep', 'remove', 'dismiss']);
    dialog.h.dispose();
  }
});

test('Trailer preparation and error read over black and provider source stays independent of adaptive palette', () => {
  const candidate = { id: 'fixture', providerKey: 'abcdefghijk', name: 'Fixture', site: 'YouTube' };
  for (const look of [...adaptiveCases, ...legacyCases]) {
    let state = 'preparing';
    const preview = component(look, 'TrailerModal', { mocks: {
      'react-native-webview': { WebView: 'WebView' },
      '../services/mobileDiagnostics': { clearMobileDiagnosticError: noop, reportMobileDiagnosticError: noop },
      '../features/trailers/trailerProviders': { createYouTubeHtml: () => '<html>test provider frame</html>', createVimeoHtml: noop },
      '../features/trailers/hooks/useTrailerSession': { useTrailerSession: () => ({
        state, candidates: [candidate], activeCandidate: candidate, messageToken: 'fixture', attempt: 1,
        transport: 'html', handleMessage: noop, retry: noop, next: noop,
      }) },
      '../features/trailers/trailerExternalTarget': { exactTrailerUrl: noop, trailerExternalTarget: noop },
    } });
    const props = { title: 'Fixture', visible: true, onClose: noop, candidates: [candidate] };
    preview.h.start(preview.render, props);
    const loading = withText(preview.h.result, 'Preparing trailer…');
    const frame = descendants(preview.h.result).find(x => x.type === 'WebView');
    assert.deepEqual(frame.props.source, { html: '<html>test provider frame</html>', baseUrl: 'https://com.okali.orion' });
    assert.equal(flat(frame.props.style).backgroundColor, '#000');
    assert.equal(frame.props.mixedContentMode, 'never');
    const adaptive = adaptiveCases.includes(look);
    if (adaptive) {
      contrast(flat(loading.props.style).color, '#000000', 4.5);
      contrast(descendants(preview.h.result).find(x => x.type === 'ActivityIndicator').props.color, '#000000', 3);
    } else assert.equal(flat(loading.props.style).color, look.theme.textSecondary);
    state = 'network-error';
    preview.h.update(props);
    const error = withText(preview.h.result, 'Trailer connection failed');
    const detail = withText(preview.h.result, 'Check your connection, retry this trailer, or open it in the provider app.');
    if (adaptive) {
      contrast(flat(error.props.style).color, '#000000', 4.5);
      contrast(flat(detail.props.style).color, '#000000', 4.5);
      contrast(descendants(preview.h.result).find(x => x.props.name === 'alert-circle-outline').props.color, '#000000', 3);
    } else {
      assert.equal(flat(error.props.style).color, look.theme.text);
      assert.equal(flat(detail.props.style).color, look.theme.textSecondary);
    }
    preview.h.dispose();
  }
});

test('Representative owned app surfaces retain readable foregrounds, action pairs and boundaries', () => {
  for (const look of adaptiveCases) {
    const { theme, effectiveAppearanceThemeId, advancedAppearanceChoices } = look;
    const profile = effectiveAppearanceThemeId === 'custom' ? 'dark' : 'light';
    assert.equal(theme.dark, profile === 'dark');
    assert.deepEqual(resolveCustomProfile(advancedAppearanceChoices, profile).issues, []);
    for (const key of ['background','surface','elevated','input','surfaceHover']) {
      for (const text of ['text','textSecondary','accent']) contrast(theme[text], theme[key], 4.5);
      contrast(compositePaletteColor(theme.border, theme[key]), theme[key], 3);
    }
    contrast(theme.onAccent, theme.accent, 4.5);
  }
});

test('Poster rating and download badges have controlled contrast on bright and dark artwork and preserve status behavior', () => {
  const movie = { id: 1, title: 'Fixture', media_type: 'movie', vote_average: 8, poster_path: '/white.jpg' };
  const series = { id: 2, name: 'Fixture', media_type: 'tv', vote_average: 8, poster_path: '/black.jpg' };
  for (const look of [...adaptiveCases, ...legacyCases]) {
    const adaptive = adaptiveCases.includes(look);
    const calls = [];
    const card = component(look, 'MediaCard', { toggleSave: item => calls.push(item.id), mocks: {
      '../features/downloads/MobileDownloadAvailabilityContext': {
        useMobileDownloadAvailability: () => ({ downloaded: true, episodeCount: 2 }),
      },
    } });
    card.h.start(card.render, { item: movie, watched: true });
    for (const item of [movie, series]) {
      card.h.update({ item, watched: true, onPress: () => calls.push('details') });
      const button = card.h.result;
      const tree = button.props.children({ pressed: false });
      const badges = descendants(tree).filter(view =>
        view.props.children?.some?.(child => ['download-outline', 'star'].includes(child?.props?.name)));
      assert.equal(badges.length, 2);
      for (const badge of badges) {
        const foregrounds = descendants(badge).filter(node => node.type === 'Text' || node.type === 'Ionicons');
        if (adaptive) {
          assert.equal(badge.type, 'View');
          const fill = flat(badge.props.style).backgroundColor;
          assert.equal(fill, look.theme.id === 'arctic-blue' ? 'rgba(10,16,25,0.70)' : '#16161C');
          for (const node of foregrounds) {
            const isText = node.type === 'Text';
            for (const artwork of ['#FFFFFF', '#000000']) {
              contrast(isText ? flat(node.props.style).color : node.props.color, compositePaletteColor(fill, artwork), isText ? 4.5 : 3);
            }
          }
        } else {
          assert.equal(badge.type, 'BlurView');
          assert.equal(badge.props.tint, look.theme.dark ? 'dark' : 'light');
          const rating = foregrounds.some(node => node.props.name === 'star');
          assert.equal(badge.props.intensity, rating ? 60 : 42);
          assert.equal(flat(badge.props.style).backgroundColor, rating ? 'rgba(0,0,0,0.6)' : 'rgba(5, 5, 10, 0.42)');
          for (const node of foregrounds.filter(node => node.type === 'Text')) {
            assert.equal(flat(node.props.style).color, look.theme.text);
          }
        }
      }
      assert.equal(descendants(tree).find(node => node.props.name === 'star').props.color, '#ffb845');
      assert.equal(descendants(tree).find(node => node.props.name === 'checkmark').props.color, look.theme.success);
      assert.equal(descendants(tree).find(node => node.type === 'Image').props.source.uri, 'w500:' + item.poster_path);
      assert.match(button.props.accessibilityLabel, /Watched/);
      assert.match(button.props.accessibilityLabel, item === movie ? /Available offline/ : /2 episodes downloaded/);
      button.props.onPress();
      button.props.onLongPress();
    }
    assert.deepEqual(calls, ['details', 1, 'details', 2]);
    card.h.dispose();
  }
});

test('Arctic MediaCard keeps artwork and dimensions with a thinner border and a contrast-safe focus ring', async () => {
  const look = adaptiveCases.at(-1);
  const card = component(look, 'MediaCard', { mocks: {
    '../features/downloads/MobileDownloadAvailabilityContext': {
      useMobileDownloadAvailability: () => ({ downloaded: true, episodeCount: 0 }),
    },
  } });
  const props = { item: { id: 1, media_type: 'movie', title: 'Fixture', poster_path: '/poster' }, watched: false, width: 140, height: 210 };
  card.h.start(card.render, props);
  const picture = () => descendants(card.h.result.props.children({ pressed: true }));
  const frame = picture().find(n => flat(n.props.style).borderColor === look.theme.border);
  assert.equal(flat(frame.props.style).borderWidth, 0.33);
  assert.match(picture().find(n => n.type === 'Image').props.source.uri, /\/poster$/);
  const base = flat(card.h.result.props.style({ pressed: false }));
  assert.deepEqual([base.width, base.height], [140, 210]);
  assert.deepEqual(flat(card.h.result.props.style({ pressed: true })).transform, [{ scale: 0.97 }]);
  contrast(flat(withText(picture(), 'Fixture').props.style).color, look.theme.background, 4.5);
  card.h.result.props.onFocus();
  await card.h.settle();
  const rings = picture().filter(n => flat(n.props.style).borderWidth === 2);
  assert.equal(rings.length, 2);
  contrast(flat(rings[0].props.style).borderColor, flat(rings[1].props.style).borderColor, 3);
  card.h.update({ ...props, disabled: true });
  assert.equal(card.h.result.props.accessibilityState.disabled, true);
  assert.ok(!picture().some(n => flat(n.props.style).borderWidth === 2));
  card.h.dispose();
});

test('Completed Downloads Play keeps icon and text contrast through press, focus and disabled states', async () => {
  const media = { id: 1, title: 'Fixture', mediaType: 'movie', libraryKind: 'movie', year: 2024 };
  const entry = { entryId: 'entry', media, groupKey: 'movie:1', primaryAssetId: 'asset', assetIds: ['asset'], updatedAt: 1 };
  const asset = { assetId: 'asset', destination: 'orion-library', availability: 'verified',
    storageTarget: { mode: 'app-private' }, actions: { open: true } };
  for (const look of [...adaptiveCases, ...legacyCases]) {
    const adaptive = adaptiveCases.includes(look);
    const calls = [], list = hookHarness(), button = hookHarness();
    let renderer = list;
    const react = Object.fromEntries(Object.keys(list.react).map(name => [name, (...args) => renderer.react[name](...args)]));
    const load = loader({
      ...sharedStubs, react,
      'react-native': { StyleSheet: { create: x => x, hairlineWidth: 1 },
        ...Object.fromEntries(['View', 'Text', 'Image', 'Pressable', 'ScrollView', 'TextInput'].map(key => [key, key])) },
      '../../context/ThemeContext': { useOrionTheme: () => look },
      '../playback/mobileSources': { MOBILE_PLAYER_SOURCES: [] },
      './nativeDownloadEngine': { cancelNativeDownloadJobV1: () => calls.push('cancel') },
      './downloadCandidateCapture': {},
    });
    const { DownloadActivityList } = load('apps/mobile/src/features/downloads/DownloadActivityList.tsx');
    list.start(DownloadActivityList, { jobs: [], assets: [asset], offlineEntries: [entry], active: false,
      onPlayInOrion: (...args) => calls.push(args), onPlayLocally: id => calls.push(['local', id]) });
    const play = descendants(list.result).find(node => node.props.label === 'Play in Orion');
    assert.ok(play);
    renderer = button;
    button.start(play.type, play.props);
    function check(pressed, focused = false, disabled = false) {
      const pressable = button.result;
      const style = flat(pressable.props.style({ pressed }));
      const label = flat(withText(pressable, 'Play in Orion').props.style).color;
      const icon = descendants(pressable).find(node => node.props.name === 'play').props.color;
      assert.equal(pressable.props.accessibilityRole, 'button');
      assert.equal(pressable.props.accessibilityLabel, 'Play Fixture in Orion');
      if (adaptive) {
        assert.equal(style.backgroundColor, disabled ? look.theme.elevated : look.theme.accent);
        contrast(label, style.backgroundColor, 4.5);
        contrast(icon, style.backgroundColor, 3);
        assert.equal(style.borderWidth, focused && !disabled ? 2 : 1);
        assert.deepEqual(pressable.props.accessibilityState, { disabled });
        if (focused && !disabled) contrast(style.borderColor, style.backgroundColor, 3);
        if (disabled) assert.equal(style.borderStyle, 'dashed');
        if (pressed && !disabled) assert.deepEqual(style.transform, [{ scale: 0.98 }]);
      } else {
        assert.equal(style.backgroundColor, pressed ? look.theme.accentSoft : look.theme.accent);
        assert.equal(style.opacity, disabled ? 0.55 : 1);
        assert.equal(label, look.theme.onAccent);
        assert.equal(icon, look.theme.onAccent);
      }
    }
    check(false);
    check(true);
    if (adaptive) {
      button.result.props.onFocus();
      await button.settle();
      check(false, true);
      check(true, true);
      button.result.props.onBlur();
      await button.settle();
      check(false);
    }
    button.result.props.onPress();
    button.update({ ...play.props, disabled: true });
    assert.equal(button.result.props.disabled, true);
    check(false, false, true);
    const localPlay = descendants(list.result).find(node => node.props.label === 'Play Locally');
    assert.ok(localPlay);
    localPlay.props.onPress();
    assert.deepEqual(calls, [[entry, asset.assetId], ['local', asset.assetId]]);
    button.dispose();
    list.dispose();
  }
});

test('Android Arctic artwork retains a transparent, contrast-safe status edge through routing and composited scroll surfaces', async () => {
  const layout = read('apps/mobile/app/_layout.tsx');
  const h = hookHarness();
  let look = adaptiveCases.at(-1);
  let pathname = '/';
  let android = true;
  let top = 24;
  const localStubs = Object.fromEntries(
    [...layout.matchAll(/^import \{ (.*) \} from '(\.\.\/src\/[^']+)'/gm)]
      .map(([, names, id]) => [id, Object.fromEntries(names.split(', ').map(name => [name, name]))]),
  );
  const profile = { ready: true, presentationReady: true, storage: {}, scopeId: 'fixture', isAdmissionOpen: () => true, canPersistRetiringPlayback: () => false };
  const Stack = Object.assign(() => null, { Screen: 'Screen' });
  const load = loader({
    ...sharedStubs, ...localStubs, react: h.react,
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'expo-router': { Stack, usePathname: () => pathname },
    'expo-font': { useFonts: () => [true] },
    ...Object.fromEntries(['inter', 'space-grotesk', 'outfit'].map(name => ['@expo-google-fonts/' + name, {}])),
    'expo-splash-screen': { preventAutoHideAsync: async () => {}, hideAsync: async () => {} },
    'react-native': { View: 'View', StyleSheet: { create: x => x }, Platform: { get OS() { return android ? 'android' : 'ios'; } } },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top }) },
    'react-native-gesture-handler': { GestureHandlerRootView: 'GestureHandlerRootView' },
    '@orion/shared/api': { initTmdbClient: noop, initAnilistClient: noop },
    '../src/services/storageAdapter': { getMobileStorageHealth: () => ({ state: 'ready' }), mmkvStorageAdapter: {} },
    '../src/context/ThemeContext': { ThemeProvider: 'ThemeProvider', useOrionTheme: () => look },
    '../src/services/motionPolicy': { resolveMotionPolicy: () => ({ screenAnimation: 'none' }) },
    '../src/features/account/LibraryProfileContext': { LibraryProfileProvider: 'LibraryProfileProvider', useOrionLibraryProfile: () => profile },
  });
  const { default: RootLayout } = load('apps/mobile/app/_layout.tsx');
  const shell = descendants(RootLayout()).find(n => n.type?.name === 'ThemedApplication');
  const bars = () => descendants(h.result).filter(n => n.type === 'StatusBar').map(n => n.props.style);
  const edge = () => descendants(h.result).find(n => n.type === 'LinearGradient');
  try {
    h.start(shell.type, shell.props);
    assert.deepEqual(bars(), ['dark']);
    assert.equal(edge(), undefined);
    descendants(h.result).find(n => n.type === 'StartupIntro').props.onComplete();
    await h.settle();
    for (const route of ['/', '/index', '/media/1', '/media/2', '/media/3', '/person/9']) {
      pathname = route;
      for (top of [24, 44, 62]) {
        h.update(shell.props);
        assert.deepEqual(bars(), ['dark', 'light']);
        const gradient = edge();
        assert.equal(gradient.props.pointerEvents, 'none');
        assert.equal(gradient.props.accessible, false);
        assert.equal(flat(gradient.props.style).position, 'absolute');
        assert.equal(flat(gradient.props.style).top, 0);
        assert.equal(flat(gradient.props.style).height * gradient.props.locations[1], top);
        const [topTint, insetTint, fadeEnd] = gradient.props.colors;
        for (const surface of ['#020202', '#FFFFFF', ARCTIC_BLUE_THEME.background]) {
          for (const tint of [topTint, insetTint]) {
            assert.notEqual(compositePaletteColor(tint, surface), compositePaletteColor(tint, '#777777'));
            contrast('#F4F4F4', compositePaletteColor(tint, surface), 4.5);
          }
          assert.equal(compositePaletteColor(fadeEnd, surface), surface);
        }
        assert.equal(gradient.props.locations.at(-1), 1);
      }
    }
    for (const route of ['/discover', '/discover?mode=search', '/settings', '/library', '/downloads',
      '/feedback', '/settings?section=account', '/player/12']) {
      pathname = route;
      h.update(shell.props);
      assert.deepEqual(bars(), ['dark']);
      assert.equal(edge(), undefined);
      contrast('#4A4A4A', look.theme.background, 4.5);
    }
    pathname = '/';
    for (look of [...legacyCases, ...adaptiveCases.filter(entry => entry.effectiveAppearanceThemeId !== 'arctic-blue'),
      { ...adaptiveCases.at(-1), effectiveAppearanceThemeId: 'custom-light' }]) {
      h.update(shell.props);
      assert.deepEqual(bars(), [look.theme.dark ? 'light' : 'dark']);
      assert.equal(edge(), undefined);
    }
    look = adaptiveCases.at(-1);
    top = 0;
    h.update(shell.props);
    assert.equal(edge(), undefined);
    top = 24;
    android = false;
    h.update(shell.props);
    assert.deepEqual(bars(), ['dark']);
    assert.equal(edge(), undefined);
  } finally { h.dispose(); }
});

let androidStatusBarCode;

function settingsModalFixture(options = {}) {
  const React = require('react');
  const { RN, testing } = require('./helpers/appearanceStudioHarness.cjs');
  const { createElement: element } = React;
  let look = options.look || adaptiveCases.at(-1);
  const calls = [];
  const layoutStorage = new Map();
  const styleRequests = [];
  let insets = { top: 20, bottom: 24, left: 0, right: 0, ...options.insets };
  let viewport = options.viewport || { width: 390, height: 840 };
  const activity = {};
  const windows = new Map([['activity', activity]]);
  const modals = new Map();
  const attachWindow = id => windows.set(id, { ...activity });
  const setWindowProp = (key, value) => windows.forEach(window => { window[key] = value; });
  const android = {
    getConstants: () => ({ HEIGHT: 24, DEFAULT_BACKGROUND_COLOR: 'transparent' }),
    setStyle: value => { styleRequests.push(value); setWindowProp('style', value); },
    setColor: value => setWindowProp('color', value),
    setHidden: value => setWindowProp('hidden', value),
    setTranslucent: value => setWindowProp('translucent', value),
  };
  if (!androidStatusBarCode) {
    const file = require.resolve('react-native/Libraries/Components/StatusBar/StatusBar.js');
    androidStatusBarCode = require('@babel/core').transformSync(require('node:fs').readFileSync(file, 'utf8'), {
      filename: file, babelrc: false, configFile: false,
      plugins: ['babel-plugin-syntax-hermes-parser', '@babel/plugin-transform-flow-strip-types',
        '@babel/plugin-transform-modules-commonjs'],
    }).code;
  }
  const imports = {
    '../../StyleSheet/processColor': value => value === 'transparent' ? 0 : 1,
    '../../Utilities/Platform': { OS: 'android' },
    './NativeStatusBarManagerAndroid': android,
    './NativeStatusBarManagerIOS': {},
  };
  const exports = {};
  new Function('require', 'exports', androidStatusBarCode)(id => Object.hasOwn(imports, id) ? imports[id] : require(id), exports);
  const NativeStatusBar = exports.default;

  function owner(file, name, id) {
    function Modal(props) {
      modals.set(id, props);
      React.useLayoutEffect(() => {
        if (!props.visible) return;
        attachWindow(id);
        return () => windows.delete(id);
      }, [props.visible]);
      return props.visible ? element(RN.View, null, props.children) : null;
    }
    function Switch({ value, accessibilityLabel, onValueChange }) {
      return element('button', { type: 'button', role: 'switch', 'aria-label': accessibilityLabel,
        'aria-checked': value, onClick: () => onValueChange(!value) });
    }
    function Pressable({ accessibilityState, ...props }) {
      return element(RN.Pressable, { ...props, accessibilityState, 'aria-checked': accessibilityState?.checked });
    }
    const load = loader({
      react: React,
      'react-native': { ...RN, Modal, Pressable, Switch, StatusBar: NativeStatusBar, useWindowDimensions: () => viewport, Platform: { OS: options.platform || 'android' } },
      '@expo/vector-icons': { Ionicons: noop },
      'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
      '../../context/ThemeContext': { useOrionTheme: () => look },
      '../context/ThemeContext': { useOrionTheme: () => look, ORION_MOBILE_THEMES: historical },
      './settingsSectionOrderPreferences': { moveSettingsSection: noop },
      '../../services/storageAdapter': {
        mmkvStorageAdapter: { get: key => layoutStorage.get(key), set: (key, value) => layoutStorage.set(key, value) },
      },
    });
    return load('apps/mobile/src/' + file + '.tsx')[name];
  }

  const Navigator = owner('features/settings/SettingsSectionNavigator', 'SettingsSectionNavigator', 'section dialog');
  const HomeLayout = owner('features/settings/HomeLayoutSettingsContent', 'HomeLayoutSettingsContent', 'home layout');
  const Confirmation = owner('components/OrionDialog', 'OrionDialog', 'confirmation');
  const Sort = owner('features/library/LibrarySortDialog', 'LibrarySortDialog', 'sort');

  function OtherDialogs() {
    const [confirmation, setConfirmation] = React.useState(false);
    const [sort, setSort] = React.useState(null);
    const [selections, setSelections] = React.useState({});
    const trigger = (label, onClick) => element('button', { type: 'button', onClick }, label);
    const dismissConfirmation = () => setConfirmation(false);
    return element(React.Fragment, null,
      trigger('Open confirmation fixture', () => setConfirmation(true)),
      trigger('Open My List sort fixture', () => setSort('MY LIST')),
      trigger('Open Glimpse sort fixture', () => setSort('GLIMPSE')),
      element(Confirmation, {
        visible: confirmation, title: 'Clear history fixture?', onDismiss: dismissConfirmation, actions: [
          { label: 'Cancel fixture', role: 'cancel', onPress: dismissConfirmation },
          { label: 'Confirm fixture', role: 'destructive', onPress: () => { calls.push('confirmed'); dismissConfirmation(); } },
        ],
      }),
      element(Sort, {
        visible: sort !== null, eyebrow: sort || undefined, selected: selections[sort] || 'manual',
        onDismiss: () => setSort(null), onSelect: value => {
          calls.push([sort, value]);
          setSelections(previous => ({ ...previous, [sort]: value }));
          setSort(null);
        },
      }),
    );
  }

  const sections = [{ id: 'account', label: 'Account' }, { id: 'appearance', label: 'Appearance' }];
  const app = (base = options.baseStyle || (look.theme.dark ? 'light-content' : 'dark-content')) => element(React.Fragment, null,
    element(NativeStatusBar, { barStyle: base, translucent: true, backgroundColor: 'transparent' }),
    element(Navigator, { sections, currentSectionId: 'account', onSelect: id => calls.push(id) }),
    element(HomeLayout),
    element(OtherDialogs),
  );
  const flush = () => testing.act(async () => { await new Promise(resolve => setImmediate(resolve)); });
  const rendered = testing.render(app());
  const click = name => testing.fireEvent.click(rendered.getByRole('button', { name }));
  return {
    rendered, testing, calls, windows, activity, attachWindow, app, flush, click, modals, layoutStorage, styleRequests,
    get topInset() { return insets.top; },
    setGeometry(nextInsets, nextViewport) { insets = nextInsets; viewport = nextViewport; rendered.rerender(app()); },
    setLook(next) { look = next; rendered.rerender(app()); },
    get modal() { return modals.get('section dialog'); },
    get entries() { return NativeStatusBar._propsStack; },
  };
}

function modalScrim(fixture, id) {
  const body = fixture.modals.get(id).children;
  const backdrop = id === 'section dialog' || id === 'home layout'
    ? descendants(body).find(item => item.props?.onPress && flat(item.props.style).position === 'absolute')
    : body;
  return flat(backdrop.props.style).backgroundColor;
}

const uniformArcticVeil = 'rgba(0,0,0,0.10)';
const decorativeArcticEdge = 'rgba(33,38,48,0.14)';

function assertInheritedModal(fixture, id, inherited = 'dark-content') {
  const modal = fixture.modals.get(id);
  assert.equal(modal.visible, true);
  assert.equal(modal.transparent, true);
  assert.equal(modal.statusBarTranslucent, true);
  assert.equal(modal.animationType, 'none');
  assert.deepEqual(fixture.windows.get(id), { style: inherited, color: 0, hidden: false, translucent: true });
  assertUnderlying(fixture, inherited);
  assert.equal(modalScrim(fixture, id) ?? 'transparent', 'transparent');

  const content = descendants(modal.children);
  assert.ok(content.some(item => item.props?.accessibilityViewIsModal));
  return assertUniformScrim(modal.children);
}

function scrimNodes(tree) {
  return descendants(tree).filter(item => item.type?.name === 'ArcticModalScrim');
}

function assertUniformScrim(tree) {
  const scrims = scrimNodes(tree);
  assert.equal(scrims.length, 1);
  const scrim = scrims[0].type(scrims[0].props);
  assert.equal(scrim.props.pointerEvents, 'none');
  assert.equal(scrim.props.accessible, false);
  assert.equal(scrim.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(scrim.props.children, undefined, 'No separate gradient or inset');
  assert.deepEqual(flat(scrim.props.style), {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: uniformArcticVeil,
  });
  return flat(scrim.props.style);
}

function sampleScrim(frame, y, backing) {
  return y < frame.top ? backing : compositePaletteColor(frame.backgroundColor, backing);
}

function assertUnderlying(fixture, style, count = 1) {
  assert.equal(fixture.activity.style, style);
  assert.equal(fixture.activity.color, 0);
  assert.equal(fixture.entries.length, count);
}

test('Arctic Jump to section inherits light-screen indicators through every dismissal', async () => {
  const f = settingsModalFixture();
  const { fireEvent, act } = f.testing;
  const open = () => fireEvent.click(f.rendered.getByRole('button', { name: 'Jump to Settings section' }));
  const backdropName = 'Close section navigator';
  try {
    await f.flush();
    assert.deepEqual(f.activity, { style: 'dark-content', color: 0, hidden: false, translucent: true });
    assert.equal(f.windows.has('section dialog'), false);
    assert.equal(f.modal.visible, false);
    const requests = f.styleRequests.length;

    const dismissals = [
      () => act(() => f.modal.onRequestClose()),
      () => fireEvent.click(f.rendered.getAllByRole('button', { name: backdropName })[1]),
      () => fireEvent.click(f.rendered.getAllByRole('button', { name: backdropName })[0]),
      () => fireEvent.click(f.rendered.getByRole('radio', { name: 'Appearance Settings section' })),
    ];
    for (const dismiss of dismissals) {
      open();
      await f.flush();
      assert.equal(f.modal.visible, true);
      assert.equal(f.modal.transparent, true);
      assert.equal(f.modal.statusBarTranslucent, true);
      const scrim = assertInheritedModal(f, 'section dialog');
      const backing = sampleScrim(scrim, f.topInset / 2, '#F7F7F7');
      assert.equal(backing, compositePaletteColor(uniformArcticVeil, '#F7F7F7'));
      contrast('#4A4A4A', backing, 4.5);

      dismiss();
      await f.flush();
      assert.equal(f.modal.visible, false);
      assert.equal(f.windows.has('section dialog'), false);
      assert.equal(f.activity.style, 'dark-content');
      assert.equal(f.activity.color, 0);
    }
    assert.deepEqual(f.calls, ['appearance']);
    assert.equal(f.styleRequests.length, requests);
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('Arctic modal inherits the underlying owner across rapid reversal and a model window reattach', async () => {
  const f = settingsModalFixture({ baseStyle: 'light-content' });
  try {
    await f.flush();
    const requests = f.styleRequests.length;
    f.click('Jump to Settings section');
    f.testing.act(() => f.modal.onRequestClose());
    f.click('Jump to Settings section');
    await f.flush();
    assertInheritedModal(f, 'section dialog', 'light-content');

    f.windows.delete('section dialog');
    f.rendered.rerender(f.app());
    f.attachWindow('section dialog');
    await f.flush();
    assertInheritedModal(f, 'section dialog', 'light-content');
    assert.ok(f.styleRequests.slice(requests).every(style => style === 'light-content'));

    f.testing.act(() => f.modal.onRequestClose());
    await f.flush();
    assertUnderlying(f, 'light-content');
    f.rendered.rerender(f.app('dark-content'));
    await f.flush();
    assertUnderlying(f, 'dark-content');
    assert.equal(f.windows.size, 1);
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('All four modal owners preserve historical themes, both Custom profiles, Player and non-Android status bars', async () => {
  const arctic = adaptiveCases.at(-1);
  const copiedColors = Object.fromEntries(['accent', 'background', 'surface', 'text', 'border']
    .map(role => [role, arctic.theme[role]]));
  const copied = { ...arctic, effectiveAppearanceThemeId: 'custom-light',
    theme: resolveAppliedAppearancePalette('custom-light', choices(copiedColors)) };
  assert.equal(copied.theme.id, 'projector-silver');
  for (const [role, color] of Object.entries(copiedColors)) assert.equal(copied.theme[role], color);
  const player = { ...arctic, theme: historical['projector-silver'] };
  const cases = [
    ...legacyCases.map(look => ({ look })),
    ...adaptiveCases.filter(look => look !== arctic).map(look => ({ look })),
    { look: copied },
    { look: player },
    { look: { ...legacyCases[0], preferences: { reducedMotion: false }, systemReducedMotion: false } },
    { look: arctic, platform: 'ios' },
    { look: arctic, platform: 'web' },
  ];
  for (const options of cases) {
    const f = settingsModalFixture(options);
    const expected = options.look.theme.dark ? 'light-content' : 'dark-content';
    try {
      for (const [label, id, scrim] of [
        ['Jump to Settings section', 'section dialog', 'rgba(0,0,0,0.56)'],
        ['Home Layout', 'home layout', 'rgba(0,0,0,0.56)'],
        ['Open confirmation fixture', 'confirmation', 'rgba(0,0,0,0.62)'],
        ['Open Glimpse sort fixture', 'sort', options.look.theme.mediaScrim],
      ]) {
        f.click(label);
        await f.flush();
        assert.equal(f.modals.get(id).transparent, true);
        assert.equal(modalScrim(f, id), scrim);
        const modal = f.modals.get(id);
        assert.equal(modal.animationType, id === 'confirmation' || options.look.preferences.reducedMotion ? 'fade' : 'slide');
        assert.equal(descendants(modal.children).some(item => item.type?.name === 'ArcticModalScrim'), false);
        assert.equal(f.windows.get(id).style, expected);
        assertUnderlying(f, expected);
        f.testing.act(() => f.modals.get(id).onRequestClose());
        await f.flush();
        assert.equal(f.windows.has(id), false);
        assertUnderlying(f, expected);
      }
    } finally { f.rendered.unmount(); await f.flush(); }
  }
});

test('Arctic modal veil covers the window continuously in portrait, cutout and landscape layouts', async () => {
  const arctic = adaptiveCases.at(-1);
  const f = settingsModalFixture({
    look: { ...arctic, preferences: { reducedMotion: false }, systemReducedMotion: false },
  });
  const backing = '#F7F7F7';
  try {
    f.click('Open confirmation fixture');
    await f.flush();
    for (const [insets, viewport] of [
      [{ top: 0, bottom: 0, left: 0, right: 0 }, { width: 360, height: 720 }],
      [{ top: 42, bottom: 24, left: 0, right: 0 }, { width: 412, height: 915 }],
      [{ top: 0, bottom: 16, left: 34, right: 10 }, { width: 915, height: 412 }],
      [{ top: 28, bottom: 16, left: 36, right: 16 }, { width: 840, height: 390 }],
    ]) {
      f.setGeometry(insets, viewport);
      await f.flush();
      const scrim = assertInheritedModal(f, 'confirmation');
      const overlay = flat(f.modals.get('confirmation').children.props.style);
      assert.equal(overlay.paddingTop, insets.top + 16);
      assert.equal(overlay.paddingBottom, insets.bottom + 16);
      const expected = compositePaletteColor(uniformArcticVeil, backing);
      for (const y of [0, insets.top, insets.top + 48, viewport.height - 1]) {
        assert.equal(sampleScrim(scrim, y, backing), expected);
      }
    }
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('Home Layout inherits status while preserving immediate editing, reset and dismissal', async () => {
  const f = settingsModalFixture();
  const { fireEvent, act } = f.testing;
  const key = 'orion.mobile.home.layout.v1';
  try {
    f.click('Home Layout');
    await f.flush();
    assertInheritedModal(f, 'home layout');
    const toggle = () => f.rendered.getByRole('switch', { name: 'Show Continue Watching on Home' });
    fireEvent.click(toggle());
    assert.deepEqual(JSON.parse(f.layoutStorage.get(key)).hidden, ['continue-watching']);
    act(() => f.modals.get('home layout').onRequestClose());
    await f.flush();
    assertUnderlying(f, 'dark-content');
    assert.equal(f.windows.has('home layout'), false);
    assert.deepEqual(JSON.parse(f.layoutStorage.get(key)).hidden, ['continue-watching']);

    f.click('Home Layout');
    await f.flush();
    assert.equal(toggle().getAttribute('aria-checked'), 'false');
    f.click('Restore default Home layout');
    assert.deepEqual(JSON.parse(f.layoutStorage.get(key)).hidden, []);
    fireEvent.click(f.rendered.getAllByRole('button', { name: 'Close Home Layout' })[0]);
    await f.flush();
    assertUnderlying(f, 'dark-content');

    f.click('Home Layout');
    fireEvent.click(f.rendered.getAllByRole('button', { name: 'Close Home Layout' })[1]);
    await f.flush();
    assertUnderlying(f, 'dark-content');
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('Orion confirmations inherit ordinary and artwork status styles and preserve action callbacks', async () => {
  const f = settingsModalFixture();
  try {
    f.click('Open confirmation fixture');
    await f.flush();
    assertInheritedModal(f, 'confirmation');
    f.click('Cancel fixture');
    await f.flush();
    assertUnderlying(f, 'dark-content');
    assert.deepEqual(f.calls, []);

    f.rendered.rerender(f.app('light-content'));
    f.click('Open confirmation fixture');
    await f.flush();
    const overArtwork = assertInheritedModal(f, 'confirmation', 'light-content');
    const artwork = sampleScrim(overArtwork, f.topInset / 2, '#585858');
    assert.equal(artwork, compositePaletteColor(uniformArcticVeil, '#585858'));
    contrast('#F4F4F4', artwork, 4.5);
    f.click('Confirm fixture');
    await f.flush();
    assertUnderlying(f, 'light-content');
    assert.deepEqual(f.calls, ['confirmed']);

    f.click('Open confirmation fixture');
    f.testing.fireEvent.click(f.rendered.getByLabelText('Close dialog'));
    await f.flush();
    assertUnderlying(f, 'light-content');
    assert.equal(f.windows.has('confirmation'), false);
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('My List and Glimpse Sort inherit status and preserve independent selections and dismissal', async () => {
  const f = settingsModalFixture();
  try {
    for (const [name, eyebrow, label, id] of [
      ['My List', 'MY LIST', 'Top rated', 'rating'], ['Glimpse', 'GLIMPSE', 'Newest first', 'year'],
    ]) {
      const open = () => f.click('Open ' + name + ' sort fixture');
      open();
      await f.flush();
      assertInheritedModal(f, 'sort');
      assert.ok(f.rendered.getByText(eyebrow));
      f.testing.fireEvent.click(f.rendered.getByRole('radio', { name: label }));
      await f.flush();
      assertUnderlying(f, 'dark-content');
      assert.deepEqual(f.calls.at(-1), [eyebrow, id]);
      open();
      await f.flush();
      assert.equal(f.rendered.getByRole('radio', { name: label }).getAttribute('aria-checked'), 'true');
      f.testing.fireEvent.click(f.rendered.getAllByRole('button', { name: 'Close sort options' })[1]);
      await f.flush();
      assertUnderlying(f, 'dark-content');
    }
    assert.deepEqual(f.calls, [['MY LIST', 'rating'], ['GLIMPSE', 'year']]);
  } finally { f.rendered.unmount(); await f.flush(); }
});

test('Arctic scrims preserve the inherited status area across overlapping and consecutive dialogs and theme changes', async () => {
  const f = settingsModalFixture();
  try {
    f.click('Home Layout');
    await f.flush();
    f.click('Open confirmation fixture');
    await f.flush();
    const lower = assertInheritedModal(f, 'home layout');
    const upper = assertInheritedModal(f, 'confirmation');
    const sampleY = f.topInset - 1;
    const combined = sampleScrim(upper, sampleY, sampleScrim(lower, sampleY, '#F7F7F7'));
    assert.equal(combined, compositePaletteColor('rgba(0,0,0,0.19)', '#F7F7F7'));
    contrast('#4A4A4A', combined, 5);

    f.testing.act(() => f.modals.get('confirmation').onRequestClose());
    await f.flush();
    assert.equal(f.windows.has('confirmation'), false);
    assertInheritedModal(f, 'home layout');

    f.testing.act(() => f.modals.get('home layout').onRequestClose());
    f.click('Open My List sort fixture');
    await f.flush();
    assert.equal(f.windows.has('home layout'), false);
    assertInheritedModal(f, 'sort');

    const arctic = adaptiveCases.at(-1);
    f.setLook({ ...arctic, theme: historical['projector-silver'] });
    await f.flush();
    assertUnderlying(f, 'dark-content');
    assert.equal(f.windows.get('sort').style, 'dark-content');
    assert.equal(modalScrim(f, 'sort'), historical['projector-silver'].mediaScrim);

    f.setLook(arctic);
    await f.flush();
    assertInheritedModal(f, 'sort');
  } finally {
    f.rendered.unmount();
    await f.flush();
    assert.equal(f.entries.length, 0);
    assert.equal(f.windows.size, 1);
  }
});

test('Connect pairing and QR notice share one Arctic veil through Back, rapid notices, and owner changes', async () => {
  const arctic = adaptiveCases.at(-1);
  const copied = { ...arctic, effectiveAppearanceThemeId: 'custom-light',
    theme: resolveAppliedAppearancePalette('custom-light', choices(Object.fromEntries(
      ['background', 'accent', 'surface', 'text', 'border'].map(key => [key, arctic.theme[key]])))) };
  for (const [look, platform, eligible] of [[arctic, 'android', true], [arctic, 'ios', false],
    [arctic, 'web', false], [copied, 'android', false],
    ...legacyCases.map(look => [look, 'android', false])]) {
    const screen = hookHarness();
    const pairing = hookHarness();
    const notice = hookHarness();
    const scannerCalls = [];
    let pinFocus = 0;
    const controller = {
      isConnected: false, connectionState: 'idle', pulseAnim: 1, scanLineAnim: 3,
      qrNotice: '', showPairingModal: false, showDisconnectModal: false, pairingMethod: 'qr',
      cameraPermission: { granted: true }, pinCode: '', desktopIp: '', discoveredDesktops: [],
      hiddenPinInputRef: { current: { focus: () => pinFocus++ } },
      setPairingMethod: method => { controller.pairingMethod = method; },
      setPinCode: value => { controller.pinCode = value; },
      setShowPairingModal: value => { controller.showPairingModal = value; },
      setQrNotice: value => { controller.qrNotice = value; },
      handleBarCodeScanned: value => { scannerCalls.push(value); controller.setQrNotice('Invalid fixture'); },
    };
    const rn = {
      StyleSheet: { create: x => x, hairlineWidth: 0.33,
        absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
      useWindowDimensions: () => ({ width: 390, height: 840 }),
      Animated: { View: 'AnimatedView' }, Platform: { OS: platform },
      InteractionManager: { runAfterInteractions: fn => fn() },
      Keyboard: { addListener: () => ({ remove: noop }) },
      AccessibilityInfo: { setAccessibilityFocus: noop },
      ...Object.fromEntries(['View', 'Text', 'Modal', 'Pressable', 'ScrollView', 'KeyboardAvoidingView', 'TextInput'].map(name => [name, name])),
    };
    const load = (h, mocks = {}) => loader({
      ...sharedStubs, react: h.react, 'react-native': rn,
      '../../context/ThemeContext': { useOrionTheme: () => look },
      '../context/ThemeContext': { useOrionTheme: () => look, ORION_MOBILE_THEMES: historical },
      ...mocks,
    });
    const connect = 'apps/mobile/src/features/connect/';
    const screenModule = load(screen, {
      './SmartConnectPairingModal': { SmartConnectPairingModal: 'Pairing' },
      '../../components/OrionDialog': { OrionDialog: 'Notice' },
      '../../components/MobilePageHeader': { MobilePageHeader: 'PageHeader' },
      './UnifiedRemoteSurface': { UnifiedRemoteSurface: 'RemoteSurface' },
      './useConnectController': { useConnectController: () => controller },
    })(connect + 'ConnectScreen.tsx');
    const pairingModule = load(pairing, { 'expo-camera': { CameraView: 'CameraView' } })(connect + 'SmartConnectPairingModal.tsx');
    const dialogModule = load(notice)('apps/mobile/src/components/OrionDialog.tsx');
    const props = name => descendants(screen.result).find(node => node.type === name).props;
    screen.start(screenModule.default, {});
    pairing.start(pairingModule.SmartConnectPairingModal, props('Pairing'));
    notice.start(dialogModule.OrionDialog, props('Notice'));
    const render = () => {
      screen.update({});
      pairing.update(props('Pairing'));
      notice.update(props('Notice'));
    };
    const camera = () => descendants(pairing.result).find(node => node.type === 'CameraView');
    const keyboard = () => descendants(pairing.result).find(node => node.type === 'KeyboardAvoidingView');
    const countVeils = modal => modal.props.visible ? scrimNodes(modal.props.children).length : 0;
    const assertNotice = lowerVisible => {
      assert.equal(props('Notice').underlyingArcticBackdrop, lowerVisible);
      assert.equal(pairing.result.props.visible, lowerVisible);
      assert.equal(notice.result.props.visible, true);
      assert.equal(countVeils(pairing.result) + countVeils(notice.result), eligible ? 1 : 0);
      const upper = notice.result.props.children;
      assert.equal(flat(upper.props.style).backgroundColor, eligible ? 'transparent' : 'rgba(0,0,0,0.62)');
      assert.ok(descendants(upper).some(node => node.props.accessibilityViewIsModal));
      const intercept = descendants(upper).find(node => node.props.accessibilityLabel === 'Close dialog');
      assert.deepEqual(flat(intercept.props.style), rn.StyleSheet.absoluteFill);
      assert.equal(intercept.props.pointerEvents, undefined);
      assert.equal(notice.result.props.transparent, true);
      return intercept;
    };
    try {
      assert.equal(pairing.result.props.visible, false);
      assert.equal(notice.result.props.visible, false);
      const scanButton = descendants(screen.result).find(node => node.type === 'Pressable' &&
        descendants(node).some(child => child.type === 'Text' && child.props.children === 'Scan QR Code'));
      scanButton.props.onPress();
      render();
      assert.equal(pairing.result.props.visible, true);
      assert.equal(pairing.result.props.animationType, eligible ? 'none' : 'fade');
      assert.equal(pairing.result.props.statusBarTranslucent, eligible ? true : undefined);
      assert.equal(countVeils(pairing.result), eligible ? 1 : 0);
      if (eligible) assertUniformScrim(pairing.result.props.children);
      assert.equal(flat(descendants(keyboard()).find(node => node.type === 'ScrollView').props.contentContainerStyle).backgroundColor,
        eligible ? 'transparent' : 'rgba(0, 0, 0, 0.88)');
      assert.equal(keyboard().props.behavior, platform === 'ios' ? 'padding' : 'height');
      assert.equal(camera().props.onBarcodeScanned, controller.handleBarCodeScanned);
      assert.deepEqual(camera().props.barcodeScannerSettings, { barcodeTypes: ['qr'] });

      camera().props.onBarcodeScanned('invalid QR fixture');
      render();
      assertNotice(true);
      const dismissByBackdrop = assertNotice(true);
      dismissByBackdrop.props.onPress();
      render();
      assert.equal(notice.result.props.visible, false);
      assert.equal(countVeils(pairing.result), eligible ? 1 : 0);
      assert.equal(pairing.result.props.visible, true);
      assert.equal(camera().props.onBarcodeScanned, controller.handleBarCodeScanned);

      // Rapid notice updates reuse one visible native host in the React tree.
      controller.setQrNotice('Second fixture');
      render();
      assertNotice(true);
      controller.setQrNotice('Replacement fixture');
      render();
      assertNotice(true);
      assert.equal(props('Notice').message, 'Replacement fixture');
      notice.result.props.onRequestClose();
      render();
      assert.equal(notice.result.props.visible, false);
      assert.equal(pairing.result.props.visible, true);

      controller.setQrNotice('Pending while pairing closes');
      render();
      pairing.result.props.onRequestClose();
      render();
      assertNotice(false);
      if (eligible) assertUniformScrim(notice.result.props.children);
      props('Notice').actions[0].onPress();
      render();
      assert.equal(notice.result.props.visible, false);
      assert.equal(countVeils(pairing.result), 0);

      controller.setPairingMethod('pin');
      controller.setShowPairingModal(true);
      render();
      pairing.result.props.onShow();
      assert.equal(pinFocus, 1);
      pairing.result.props.onRequestClose();
      controller.setQrNotice('Standalone after close');
      render();
      assertNotice(false);
      assert.deepEqual(scannerCalls, ['invalid QR fixture']);
    } finally { screen.dispose(); pairing.dispose(); notice.dispose(); }
  }
});

test('Arctic modal contrast budget rejects duplicate Connect veils and third ordinary layers', () => {
  const gray = '#4A4A4A';
  const light = '#F4F4F4';
  const overlay = (surface, layers) => Array.from({ length: layers }).reduce(
    previous => compositePaletteColor(uniformArcticVeil, previous), surface);
  for (const layers of [1, 2]) {
    contrast(gray, overlay('#F7F7F7', layers), 5);
    contrast(gray, overlay('#F7F7F7', layers), 3.3);
  }
  assert.ok(paletteContrast(gray, overlay('#F7F7F7', 3)) < 4.5);
  contrast(gray, overlay('#DBDEE3', 1), 4.5);
  contrast(gray, overlay('#DBDEE3', 1), 3.3);
  assert.ok(paletteContrast(gray, overlay('#DBDEE3', 2)) < 4.5);
  assert.ok(paletteContrast(gray, compositePaletteColor('rgba(0,0,0,0.30)', '#DBDEE3')) < 4.5);
  for (const surface of ['#000000', '#FFFFFF']) {
    const artwork = compositePaletteColor('rgba(0,0,0,0.60)', surface);
    contrast(light, overlay(artwork, 2), 5);
    const downloadOptions = compositePaletteColor('rgba(0,0,0,0.78)', artwork);
    contrast(light, overlay(downloadOptions, 1), 5);
  }
  const downloadOwner = read('apps/mobile/src/components/DownloadModal.tsx');
  assert.match(downloadOwner, /<Modal visible=\{visible\}/);
  assert.match(downloadOwner, /<OrionDialog\s+visible=\{Boolean\(warningSourceId\)\}/);
  assert.match(downloadOwner, /style=\{styles.backdrop\}/);
  assert.match(read('apps/mobile/src/components/DownloadModalPresentation.tsx'), /backdrop:[^\n]*rgba\(0,\s*0,\s*0,\s*0\.78\)/);
});

test('Arctic decorative boundaries keep historical and copied themes, functional inputs, and selected chips intact', () => {
  const { decorativePresentationBorder } = pure(appearance + 'appearanceStudioContrast.ts');
  const { createDiscoverStyles } = loader({
    'react-native': { StyleSheet: { create: x => x, hairlineWidth: 0.33 }, Platform: { OS: 'android' } },
  })('apps/mobile/src/features/discover/discoverStyles.ts');
  const exact = Object.fromEntries(['background', 'accent', 'surface', 'text', 'border'].map(key => [key, ARCTIC_BLUE_THEME[key]]));
  const copy = resolveAppliedAppearancePalette('custom-light', choices(exact));
  const customDark = resolveAppliedAppearancePalette('custom', choices({}, exact));
  assert.deepEqual(exact, { background: '#F7F7F7', accent: '#0F2650', surface: '#FFFFFF', text: '#172B49', border: '#69778D' });
  for (const theme of [ARCTIC_BLUE_THEME, ...Object.values(historical), copy, customDark]) {
    const isArctic = theme.id === 'arctic-blue';
    const decorative = isArctic ? decorativeArcticEdge : theme.border;
    assert.equal(decorativePresentationBorder(theme), decorative);
    const styles = createDiscoverStyles(theme);
    for (const name of ['filterPill', 'regionPill', 'subfilterPill']) {
      assert.equal(styles[name].borderColor, decorative);
      assert.equal(styles[name + 'Active'].borderColor, theme.accent);
      if (isArctic) {
        contrast(styles[name + 'Text'].color, styles[name].backgroundColor, 4.5);
        const activeSurface = compositePaletteColor(styles[name + 'Active'].backgroundColor, theme.background);
        contrast(styles[name + 'Active'].borderColor, theme.background, 3);
        contrast(styles[name + 'TextActive'].color, activeSurface, 4.5);
      }
    }
    assert.equal(styles.searchContainer.borderColor, theme.border);
    assert.equal(styles.searchContainerFocused.borderColor, undefined);
    assert.ok(styles.searchContainerFocused.elevation > 0);
    if (isArctic) {
      contrast(styles.searchContainer.borderColor, theme.input, 3);
      assert.ok(paletteContrast(compositePaletteColor(decorative, theme.surface), theme.surface) < 3);
    }
  }
});

function deferredModalResult() {
  let resolve; let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function modalRoute(harness) {
  let focused = true;
  return {
    router: {
      useIsFocused: () => focused,
      useFocusEffect: effect => harness.react.useEffect(() => focused ? effect() : undefined, [effect, focused]),
      useRouter: () => ({ back: noop }),
    },
    focus(next) { focused = next; harness.update({}); },
  };
}

function localModalLoader(harness, look, mocks, platform = 'android', native = {}) {
  return loader({
    ...sharedStubs, react: harness.react,
    'react-native': {
      StyleSheet: { create: styles => styles, hairlineWidth: 1,
        absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
      Platform: { OS: platform }, useWindowDimensions: () => ({ width: 390, height: 840 }),
      ...Object.fromEntries(['View','Text','Image','Modal','ScrollView','Pressable','KeyboardAvoidingView','Switch'].map(kind => [kind, kind])),
      ...native,
    },
    '../../context/ThemeContext': { useOrionTheme: () => look },
    ...mocks,
  });
}

function feedbackOwnershipFixture() {
  const h = hookHarness();
  const route = modalRoute(h);
  const requests = [], saves = [], screenshotRemovals = [];
  let back;
  const initialDraft = { type: 'problem', area: 'Settings', message: 'Synthetic test draft', diagnostics: true,
    previousSession: true, severity: 'Annoying', incidentId: 'incident' };
  const look = adaptiveCases.at(-1);
  const { default: FeedbackScreen } = localModalLoader(h, look, {
    'expo-router': route.router,
    'expo-constants': { expoConfig: { version: '4.0.0' } },
    '../../components/OrionDialog': { OrionDialog: 'FeedbackConfirmation' },
    '../../components/MobilePageHeader': { MobilePageHeader: 'MobilePageHeader' },
    '../../context/NetworkContext': { useNetworkStatus: () => ({ online: true }) },
    '../../context/PerformanceContext': { usePerformanceProfile: () => ({ resolvedProfile: 'balanced' }) },
    './FeedbackControls': { FeedbackButton: 'FeedbackButton', FeedbackField: 'FeedbackField', FeedbackText: 'FeedbackText' },
    './FeedbackDiagnosticPreview': { FeedbackDiagnosticPreview: 'FeedbackDiagnosticPreview' },
    './FeedbackReportContent': { FeedbackReportContent: 'FeedbackReportContent' },
    './OrionContentDialog': { OrionContentDialog: 'OrionContentDialog' },
    './feedbackDiagnostics': {
      feedbackDiagnosticState: () => ({ incidents: [], previousSession: {} }),
      generateFeedbackReport: (area, app, context, incidentId, previousSession) => ({ area, app, context, incidentId, previousSession }),
    },
    './feedbackStore': {
      initializeFeedback: async () => ({ draft: { ...initialDraft }, history: [], totalSent: 0 }),
      saveFeedback: record => saves.push(record),
      feedbackNative: {
        environment() {
          const request = deferredModalResult();
          requests.push(request);
          return request.promise;
        },
        removeScreenshot: () => screenshotRemovals.push(true),
      },
    },
    './feedbackModel': { FEEDBACK_AREAS: ['Settings','Downloads'] },
    './feedbackTransport': { feedbackTransport: { send: () => assert.fail('No feedback should be sent') } },
  }, 'android', {
    BackHandler: { addEventListener(name, callback) {
      assert.equal(name, 'hardwareBackPress');
      back = callback;
      return { remove() { if (back === callback) back = null; } };
    } },
  })('apps/mobile/src/features/feedback/FeedbackScreen.tsx');
  h.start(FeedbackScreen,{});
  const prop = (type, predicate = () => true) => descendants(h.result).find(item => item.type === type && predicate(item.props))?.props;
  const button = label => prop('FeedbackButton', props => props.label === label);
  const press = async label => { assert.ok(button(label),label); button(label).onPress(); await h.settle(); };
  const preview = () => prop('FeedbackDiagnosticPreview');
  const area = () => prop('OrionContentDialog');
  const confirmation = () => prop('FeedbackConfirmation');
  const state = () => [Boolean(preview().report),area().visible,confirmation().visible];
  return { h, route, requests, saves, screenshotRemovals, initialDraft, prop, press, preview, area, confirmation, state,
    back: () => { assert.equal(back(),true); },
    resolve: async (index, device) => { requests[index].resolve({ device }); await h.settle(); },
  };
}

test('Feedback drops a deferred preview after Back, cancelled discard and area ownership', async () => {
  const f = feedbackOwnershipFixture();
  try {
    await f.h.settle();
    await f.press('Continue draft');
    await f.press('View included information');
    f.back();
    await f.h.settle();
    assert.equal(f.confirmation().title, 'Discard this report?');
    assert.deepEqual(f.state(),[false,false,true]);
    await f.resolve(0,'stale after Back');
    assert.deepEqual(f.state(),[false,false,true]);
    f.confirmation().onDismiss();
    await f.h.settle();
    assert.deepEqual(f.state(),[false,false,false]);

    await f.press('View included information');
    await f.press('Settings');
    assert.equal(f.area().arcticFeedbackBackdrop,true);
    await f.resolve(1,'stale after opening area picker');
    assert.deepEqual(f.state(),[false,true,false]);
    await f.press('Downloads');
    assert.deepEqual(f.state(),[false,false,false]);
    assert.equal(f.saves.at(-1).draft.area,'Downloads');
    assert.equal(f.saves.at(-1).draft.message,f.initialDraft.message);
    assert.equal(f.saves.at(-1).draft.diagnostics,true);
    assert.equal(f.saves.at(-1).draft.previousSession,true);
    assert.equal(f.saves.at(-1).draft.incidentId,undefined);

    await f.press('View included information');
    await f.resolve(2,'new valid preview');
    assert.deepEqual(f.state(),[true,false,false]);
    assert.equal(f.preview().report.area,'Downloads');
    assert.equal(f.preview().report.app.device,'new valid preview');
    assert.equal(f.preview().severity,'Annoying');
    f.preview().onClose();
    await f.h.settle();
    assert.deepEqual(f.state(),[false,false,false]);
    assert.deepEqual(f.screenshotRemovals,[]);
  } finally { f.h.dispose(); }
});

test('Feedback accepts only the current diagnostic request and invalidates it on departure or discard', async () => {
  const f = feedbackOwnershipFixture();
  try {
    await f.h.settle();
    await f.press('Continue draft');
    await f.press('View recent issue details');
    await f.press('View included information');
    await f.resolve(1,'newer first');
    assert.equal(f.preview().report.app.device,'newer first');
    f.preview().onClose();
    await f.h.settle();
    await f.resolve(0,'older after dismissal');
    assert.deepEqual(f.state(),[false,false,false]);

    await f.press('View included information');
    f.route.focus(false);
    f.route.focus(true);
    await f.resolve(2,'old visit');
    assert.deepEqual(f.state(),[false,false,false]);

    await f.press('View included information');
    f.requests[3].reject(new Error('synthetic native error'));
    await f.h.settle();
    const error = () => f.prop('Text', props => props.accessibilityRole==='alert')?.children;
    assert.equal(error(),'Included information is unavailable. You can send without diagnostics.');
    await f.press('View recent issue details');
    await f.press('View included information');
    f.requests[4].reject(new Error('superseded'));
    await f.resolve(5,'still valid');
    assert.equal(f.preview().report.app.device,'still valid');
    f.back();
    await f.h.settle();
    assert.deepEqual(f.state(),[false,false,false]);

    await f.press('View included information');
    f.back();
    await f.h.settle();
    f.confirmation().actions.find(action => action.label==='Discard').onPress();
    await f.h.settle();
    await f.resolve(6,'stale after synthetic discard');
    assert.deepEqual(f.state(),[false,false,false]);
    assert.equal(f.saves.at(-1).draft,null);
    assert.equal(f.screenshotRemovals.length,1);
  } finally { f.h.dispose(); }
  const unmounted = feedbackOwnershipFixture();
  await unmounted.h.settle();
  await unmounted.press('Continue draft');
  await unmounted.press('View included information');
  const request = unmounted.requests[0];
  unmounted.h.dispose();
  request.reject(new Error('late after unmount'));
  await unmounted.h.settle();
  assert.deepEqual(unmounted.saves,[]);
});

test('Only Feedback content dialogs opt into the Android Arctic shallow backdrop', () => {
  const arctic = adaptiveCases.at(-1);
  const copy = { ...arctic, theme: resolveAppliedAppearancePalette('custom-light', choices(Object.fromEntries(
    ['background','accent','surface','text','border'].map(role => [role, arctic.theme[role]])))) };
  for (const [look, platform, opted] of [[arctic,'android',true],[arctic,'ios',false],[arctic,'web',false],
    [copy,'android',false], ...legacyCases.map(look => [look,'android',false]), ...adaptiveCases.slice(0,-1).map(look=>[look,'android',false])]) {
    const caller = hookHarness(), dialog = hookHarness();
    const events = [];
    const controlled = { ...look, systemReducedMotion: false, preferences: { reducedMotion: false } };
    const load = localModalLoader(caller,controlled,{
      './OrionContentDialog': { OrionContentDialog: 'Content' },
      '../feedback/OrionContentDialog': { OrionContentDialog: 'Content' },
      './FeedbackControls': { FeedbackText: 'FeedbackText' },
    },platform);
    const { FeedbackDiagnosticPreview } = load('apps/mobile/src/features/feedback/FeedbackDiagnosticPreview.tsx');
    const { ReleaseNotesDialog } = load('apps/mobile/src/features/releaseNotes/ReleaseNotesDialog.tsx');
    const { OrionContentDialog } = localModalLoader(dialog,controlled, {
      '../../context/PerformanceContext': { usePerformanceProfile: () => ({ resolvedProfile: 'balanced' }) },
    },platform,{
      AccessibilityInfo: { announceForAccessibility: value => events.push(value), setAccessibilityFocus: id => events.push(id) },
      findNodeHandle: target => { assert.ok(target); return 42; },
    })('apps/mobile/src/features/feedback/OrionContentDialog.tsx');
    const close = () => events.push('close');
    try {
      caller.start(FeedbackDiagnosticPreview,{ report: { app:{}, context:{}, events:[] }, onClose:close });
      assert.equal(caller.result.props.arcticFeedbackBackdrop,true);
      dialog.start(OrionContentDialog,caller.result.props);
      assert.equal(dialog.result.props.animationType,opted ? 'none' : 'fade');
      assert.equal(dialog.result.props.statusBarTranslucent,true);
      assert.equal(dialog.result.props.transparent,true);
      assert.equal(flat(dialog.result.props.children.props.style).backgroundColor,opted ? 'transparent' : look.theme.mediaScrim);
      assert.equal(scrimNodes(dialog.result).length,opted ? 1 : 0);
      if (opted) assertUniformScrim(dialog.result);
      const tree = descendants(dialog.result);
      assert.ok(tree.some(item => item.props.accessibilityViewIsModal));
      tree.find(item => item.props.accessibilityRole==='header').props.ref.current={};
      dialog.result.props.onShow();
      dialog.result.props.onRequestClose();
      assert.deepEqual(events,['Included information',42,'close']);

      caller.start(ReleaseNotesDialog,{document:{title:'Release Notes', version:'4.0.0', notes:'- A release item'}, onClose:close});
      assert.equal(caller.result.props.arcticFeedbackBackdrop,undefined);
      dialog.update(caller.result.props);
      assert.equal(dialog.result.props.animationType,'fade');
      assert.equal(flat(dialog.result.props.children.props.style).backgroundColor,look.theme.mediaScrim);
      assert.equal(scrimNodes(dialog.result).length,0);
    } finally { caller.dispose(); dialog.dispose(); }
  }
});

function downloadOwnershipFixture(look = adaptiveCases.at(-1), platform = 'android') {
  const screen = hookHarness(), manager = hookHarness(), subtitles = hookHarness();
  const route = modalRoute(screen);
  const requests = [];
  const asset = { assetId:'synthetic', media:{ id:1, title:'Synthetic title', mediaType:'movie', libraryKind:'movie' },
    destination:'orion-library', storageTarget:{ mode:'app-private' }, locator:{}, tracks:[], artifacts:[],
    actions:{ open:true }, availability:'verified' };
  const mustNotRun = () => assert.fail('The ownership test must not perform native data actions');
  const engine = { reconcileNativeDownloadsV1:async()=>{},
    playNativeDownloadAssetLocallyV1(id) {
      assert.equal(id,asset.assetId);
      const request=deferredModalResult();
      requests.push(request);
      return request.promise;
    },
    deleteAllNativeDownloadsV1:mustNotRun, deleteNativeDownloadAssetsV1:mustNotRun,
    addNativeCompletedSubtitleV1:mustNotRun, removeNativeCompletedSubtitleV1:mustNotRun,
  };
  const { default: DownloadsScreen } = localModalLoader(screen,look,{
    'expo-router':route.router,
    '../../src/context/ThemeContext':{ useOrionTheme:()=>look },
    '../../src/services/responsive':{ useResponsiveLayout:()=>({isTablet:false}) },
    '../../src/components/MobilePageHeader':{ MobilePageHeader:'MobilePageHeader' },
    '../../src/components/OrionDialog':{ OrionDialog:'PlaybackError' },
    '../../src/services/downloadManager':{ getMobileDownloadCapability:()=>({available:true}) },
    '../../src/features/downloads/DownloadActivityList':{ DownloadActivityList:'DownloadList' },
    '../../src/features/downloads/downloadCandidateCapture':{},
    '../../src/features/downloads/downloadIdentity':{},
    '../../src/features/playback/mobileSources':{},
    '../../src/features/downloads/DownloadManagementSheet':{DownloadManagementSheet:'Management'},
    '../../src/features/downloads/downloadRepository':{
      deriveMobileDownloadLibrarySummaryV1:()=>({completedTitleCount:1,needsAttentionCount:0,storedBytes:0}),
      listMobileDownloadAssetsV1:()=>[asset], listMobileDownloadJobsV1:()=>[],
      listOfflineMediaEntriesV1:()=>[{entryId:'entry'}], subscribeMobileDownloadRepositoryV1:()=>noop,
    },
    '../../src/features/downloads/nativeDownloadEngine':engine,
    '../../src/features/downloads/downloadPreferences':{
      getMobileDownloadPreferencesV1:()=>({preferredQuality:'best'}), subscribeMobileDownloadPreferencesV1:()=>noop,
    },
  },platform)('apps/mobile/app/(tabs)/downloads.tsx');
  const { DownloadManagementSheet } = localModalLoader(manager,look,{
    '../../services/responsive':{useResponsiveLayout:()=>({isTablet:false})},
    './nativeDownloadEngine':engine, './downloadPreferences':{},
    './CompletedSubtitleManager':{CompletedSubtitleManager:'SubtitleManager'},
  },platform)('apps/mobile/src/features/downloads/DownloadManagementSheet.tsx');
  const { CompletedSubtitleManager } = localModalLoader(subtitles,look,{
    './nativeDownloadEngine':engine, './downloadSubtitles':{ discoverMobileDownloadSubtitlesV1:mustNotRun }, './downloadIdentity':{},
  },platform)('apps/mobile/src/features/downloads/CompletedSubtitleManager.tsx');
  const prop = (h,type) => descendants(h.result).find(node=>node.type===type).props;
  screen.start(DownloadsScreen,{});
  manager.start(DownloadManagementSheet,prop(screen,'Management'));
  subtitles.start(CompletedSubtitleManager,prop(manager,'SubtitleManager'));
  const refresh = async () => {
    await screen.settle();
    manager.update(prop(screen,'Management'));
    await manager.settle();
    subtitles.update(prop(manager,'SubtitleManager'));
    await subtitles.settle();
  };
  return { screen, manager, subtitles, route, requests, refresh, error:()=>prop(screen,'PlaybackError'),
    openManagement:()=>prop(screen,'DownloadList').onManageAssets([asset.assetId]),
    play:()=>prop(screen,'DownloadList').onPlayLocally(asset.assetId),
    childModal:()=>descendants(manager.result.props.children).find(node=>node.type==='Modal'),
    action:label=>descendants(manager.result).find(node=>node.props.label===label).props.onPress,
    dispose(){screen.dispose();manager.dispose();subtitles.dispose();},
  };
}

test('Downloads holds a valid Play Locally failure through delete cancel and subtitle Back', async () => {
  const f=downloadOwnershipFixture();
  try {
    await f.refresh();
    f.play();
    f.openManagement();
    await f.refresh();
    assert.equal(f.manager.result.props.visible,true);
    assert.equal(f.manager.result.props.animationType,'none');
    assertUniformScrim(f.manager.result);
    assert.equal(f.error().visible,false);

    f.action('Delete all downloads')();
    await f.refresh();
    assert.equal(f.childModal().props.visible,true);
    assert.equal(f.childModal().props.transparent,true);
    assert.equal(f.childModal().props.statusBarTranslucent,true);
    assert.equal(f.childModal().props.animationType,'none');
    assert.equal(flat(f.childModal().props.children.props.style).backgroundColor,'transparent');
    assert.equal(scrimNodes(f.manager.result).length,1);
    assert.ok(descendants(f.childModal()).some(node=>node.props.accessibilityViewIsModal));
    f.requests[0].reject(new Error('synthetic failure during confirmation'));
    await f.refresh();
    assert.equal(f.error().visible,false);
    f.action('Keep downloads')();
    await f.refresh();
    assert.equal(f.childModal().props.visible,false);
    assert.equal(f.error().visible,false);
    f.manager.result.props.onRequestClose();
    await f.refresh();
    assert.equal(f.manager.result.props.visible,false);
    assert.equal(f.error().visible,true);
    assert.equal(f.error().message,'synthetic failure during confirmation');
    f.error().onDismiss();
    await f.refresh();
    assert.equal(f.error().visible,false);

    f.play();
    f.openManagement();
    await f.refresh();
    f.action('Manage Subtitles')();
    await f.refresh();
    assert.equal(f.subtitles.result.props.visible,true);
    assert.equal(f.subtitles.result.props.transparent,true);
    assert.equal(f.subtitles.result.props.statusBarTranslucent,true);
    assert.equal(f.subtitles.result.props.animationType,'none');
    assert.equal(flat(f.subtitles.result.props.children.props.style).backgroundColor,'transparent');
    assert.ok(descendants(f.subtitles.result).some(node=>node.props.accessibilityViewIsModal));
    assert.equal(scrimNodes(f.manager.result).length+scrimNodes(f.subtitles.result).length,1);
    f.requests[1].reject(new Error('synthetic failure during subtitles'));
    await f.refresh();
    assert.equal(f.error().visible,false);
    f.subtitles.result.props.onRequestClose();
    await f.refresh();
    assert.equal(f.subtitles.result.props.visible,false);
    assert.equal(f.error().visible,false);
    f.manager.result.props.onRequestClose();
    await f.refresh();
    assert.equal(f.error().visible,true);
    assert.equal(f.error().message,'synthetic failure during subtitles');
  } finally { f.dispose(); }
});

test('Downloads errors remain attached to the latest attempt and its focused route visit', async () => {
  const f=downloadOwnershipFixture();
  try {
    f.play();
    f.requests[0].reject(new Error('immediate failure'));
    await f.refresh();
    assert.equal(f.error().visible,true);
    assert.equal(f.error().message,'immediate failure');
    f.error().actions[0].onPress();
    await f.refresh();
    assert.equal(f.error().visible,false);

    f.play();
    f.play();
    f.openManagement();
    await f.refresh();
    f.requests[2].reject(new Error('latest'));
    await f.refresh();
    f.requests[1].reject(new Error('older last'));
    await f.refresh();
    assert.equal(f.error().visible,false);
    f.manager.result.props.onRequestClose();
    await f.refresh();
    assert.equal(f.error().message,'latest');
    f.error().onDismiss();
    await f.refresh();

    f.play();
    f.openManagement();
    await f.refresh();
    f.route.focus(false);
    await f.refresh();
    f.route.focus(true);
    f.requests[3].reject(new Error('previous route visit'));
    await f.refresh();
    assert.equal(f.manager.result.props.visible,false);
    assert.equal(f.error().visible,false);

    f.play();
    f.openManagement();
    await f.refresh();
    f.requests[4].reject(new Error('deferred before departure'));
    await f.refresh();
    assert.equal(f.error().visible,false);
    f.route.focus(false);
    await f.refresh();
    f.route.focus(true);
    await f.refresh();
    assert.equal(f.error().visible,false);

    f.play();
    f.play();
    f.requests[6].resolve();
    f.requests[5].reject(new Error('superseded after success'));
    await f.refresh();
    assert.equal(f.error().visible,false);
    f.play();
    f.requests[7].reject(new Error('next valid request'));
    await f.refresh();
    assert.equal(f.error().message,'next valid request');
    assert.equal(f.error().visible,true);
    f.error().onDismiss();
    await f.refresh();
    assert.equal(f.error().visible,false);
  } finally { f.dispose(); }
});

test('Downloads retains non-Arctic management and subtitle presentation', async () => {
  const arctic=adaptiveCases.at(-1);
  for (const [look,platform] of [[arctic,'ios'],[arctic,'web'],
    ...legacyCases.map(look=>[look,'android']), ...adaptiveCases.slice(0,-1).map(look=>[look,'android'])]) {
    const f=downloadOwnershipFixture(look,platform);
    try {
      f.openManagement();
      await f.refresh();
      assert.equal(f.manager.result.props.visible,true);
      assert.equal(scrimNodes(f.manager.result).length,0);
      assert.equal(flat(f.manager.result.props.children.props.style).backgroundColor,look.theme.mediaScrim);
      assert.equal(f.manager.result.props.animationType,look.preferences.reducedMotion?'fade':'slide');
      f.action('Delete all downloads')();
      await f.refresh();
      assert.equal(f.childModal().props.visible,true);
      assert.equal(f.childModal().props.animationType,'fade');
      assert.equal(flat(f.childModal().props.children.props.style).backgroundColor,look.theme.mediaScrim);
      f.action('Keep downloads')();
      await f.refresh();
      f.action('Manage Subtitles')();
      await f.refresh();
      assert.equal(f.subtitles.result.props.visible,true);
      assert.equal(f.subtitles.result.props.statusBarTranslucent,undefined);
      assert.equal(f.subtitles.result.props.animationType,'fade');
      assert.equal(flat(f.subtitles.result.props.children.props.style).backgroundColor,look.theme.mediaScrim);
    } finally { f.dispose(); }
  }
});

test('Android Arctic Resume selects readable system icons over the existing modal scrim and preserves Player appearance and actions', () => {
  let themeId = 'arctic-blue';
  let platform = 'android';
  const calls = [];
  const playerTheme = historical['projector-silver'];
  const load = loader({
    ...sharedStubs,
    'react-native': { Platform: { get OS() { return platform; } }, StyleSheet: { create: x => x },
      useWindowDimensions: () => ({ width: 390, height: 840 }),
      ...Object.fromEntries(['View', 'Text', 'Pressable', 'Modal', 'ScrollView', 'StatusBar'].map(x => [x, x])) },
    '../../context/ThemeContext': { useOrionTheme: () => ({ theme: playerTheme, effectiveAppearanceThemeId: themeId }) },
  });
  const { ResumePlaybackPrompt } = load('apps/mobile/src/features/playback/ResumePlaybackPrompt.tsx');
  const props = { title: 'Fixture', savedTime: 60, onChoose: x => calls.push(x), onCancel: () => calls.push('cancel') };
  const bar = modal => descendants(modal).find(n => n.type === 'StatusBar');
  const modal = ResumePlaybackPrompt(props);
  assert.equal(modal.type, 'Modal');
  assert.equal(modal.props.statusBarTranslucent, true);
  assert.deepEqual(bar(modal).props, { barStyle: 'light-content' });
  assert.equal(descendants(modal).some(n => flat(n.props.style).top === 0), false);
  const scrim = flat(descendants(modal).find(n => n.type === 'ScrollView').props.style).backgroundColor;
  assert.equal(scrim, playerTheme.mediaScrim);
  for (const surface of ['#000000', '#FFFFFF', ARCTIC_BLUE_THEME.background]) {
    contrast('#F4F4F4', compositePaletteColor(scrim, surface), 4.5);
  }
  const resume = descendants(modal).find(n => n.type === 'Pressable' && descendants(n).some(
    child => child.type === 'Text' && child.props.children?.[0] === 'Resume from '));
  assert.ok(resume);
  assert.equal(flat(resume.props.style).backgroundColor, playerTheme.accent);
  resume.props.onPress();
  modal.props.onRequestClose();
  assert.deepEqual(calls, ['resume', 'cancel']);
  for (themeId of [...presetIds, 'custom-light']) assert.equal(bar(ResumePlaybackPrompt(props)), undefined);
  themeId = 'arctic-blue';
  platform = 'ios';
  assert.equal(bar(ResumePlaybackPrompt(props)), undefined);
});

test('Player route scopes the complete historical theme and native handoff without preference writes', () => {
  const React = require('react');
  const { RN, testing } = require('./helpers/appearanceStudioHarness.cjs');
  const { createElement: element } = React;
  const adaptive = colors[0];
  const cases = [
    ['custom-light', adaptive, true, historical['projector-silver']],
    ['custom', adaptive, true, historical.custom],
    ['arctic-blue', { ...adaptive, lightTheme: 'arctic-blue' }, true, historical['projector-silver']],
    ['arctic-blue', adaptive, false, historical['projector-silver']],
    ...presetIds.map(id => [id, choices({}, {}, 'legacy'), false, historical[id]]),
    ['custom', choices({}, { accent: '#285E95' }, 'legacy'), false, resolvePalette('custom', '#285E95')],
  ];
  for (const [id, saved, follows, expected] of cases) {
    const preferences = { schemaVersion: 3, ...saved, manualTheme: id, followSystem: follows, reducedMotion: true };
    const stored = JSON.stringify(preferences);
    const local = new Map([['mobileThemePreferencesV3', stored],
      ['mobileThemePreferencesV2', '{"schemaVersion":2}'], ['mobileThemePreferencesV1', '{"schemaVersion":1}']]);
    const originalRecords = [...local], writes = [], reads = [], launches = [];
    const appearanceListeners = new Set();
    let scheme = id === 'custom-light' || (id === 'arctic-blue' && follows) ? 'light' : 'dark';
    let outer, inside, mounted = 0;
    const telemetry = { emitTelemetry: noop, getVerifiedSnapshot: noop, flush: noop };
    let context, NativeSurface;
    function AppThemeProbe() { outer = context.useOrionTheme(); return null; }
    function PlayerScreen() {
      inside = context.useOrionTheme();
      React.useEffect(() => { mounted++; }, []);
      return element(NativeSurface, {
        assetId: 'asset', id: 1, title: 'Fixture', type: 'movie', sourceId: 'local',
        initialResumeTime: 37, onExit: noop,
      });
    }
    const load = loader({
      'react-native': {
        ...RN, Appearance: { getColorScheme: () => scheme, addChangeListener: fn => {
          appearanceListeners.add(fn); return { remove: () => appearanceListeners.delete(fn) };
        } },
        AppState: { addEventListener: () => ({ remove: noop }) },
      },
      'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) },
      'expo-router': { useNavigation: () => { throw new Error('Movie theme fixture must not mount Offline Up Next'); } },
      '../downloads/downloadRepository': { readMobileDownloadRepositoryV1: () => { throw new Error('Movie fixture must not consult offline successors'); } },
      '../library/offlineArtworkCache': { getOfflineArtworkUri: () => { throw new Error('Movie fixture must not consult offline artwork'); } },
      '@expo/vector-icons': { Ionicons: () => null },
      '../../src/features/playback/PlayerScreen': { __esModule: true, default: PlayerScreen },
      '../services/storageAdapter': { mmkvStorageAdapter: {
        get: key => { reads.push(key); return local.get(key) ?? null; },
        set: (key, value) => { writes.push([key, value]); local.set(key, value); },
      }, getMobileStorageHealth: () => ({ state: 'ready' }) },
      '../hooks/useSystemReducedMotion': { useSystemReducedMotion: () => false },
      '../../context/LibraryContext': { useLibraryPlaybackActions: () => ({ recordPlayback: noop }) },
      '../downloads/nativeDownloadEngine': {
        subscribeNativeFinalizedPlayerProgressV1: () => noop,
        launchNativeFinalizedPlayerV1: payload => { launches.push(payload); return new Promise(() => {}); },
      },
      './presentationPreferences': { getPresentationPreference: () => 'fill', savePresentationPreference: noop },
      './usePlaybackTelemetryController': { usePlaybackTelemetryController: () => telemetry },
    });
    context = load(themeSource);
    NativeSurface = load('apps/mobile/src/features/playback/OrionFinalizedPlayerActivitySurface.tsx').OrionFinalizedPlayerActivitySurface;
    const Route = load('apps/mobile/app/player/[id].tsx').default;
    const app = playing => element(context.ThemeProvider, null,
      element(AppThemeProbe, { key: 'app' }), playing && element(Route, { key: 'player' }));
    const view = testing.render(app(false));
    try {
      const appBefore = outer, originalTheme = outer.theme;
      assert.equal(outer.effectiveAppearanceThemeId, id);
      view.rerender(app(true));
      assert.deepEqual(inside.theme, expected, id);
      for (const key of Object.keys(outer).filter(key => key !== 'theme')) {
        assert.equal(inside[key], outer[key], id + ' ' + key);
      }
      assert.deepEqual(outer.theme, originalTheme);
      const { accent, onAccent, text, textSecondary, mediaScrim, surface, elevated, border } = expected;
      const payload = { accent, onAccent, text, textSecondary, mediaScrim, surface, elevated, border, reducedMotion: true };
      assert.equal(launches.length, 1);
      const { playbackSessionId } = launches[0];
      assert.match(playbackSessionId, /^offline-player-[0-9a-z]+-[0-9a-z]+$/);
      assert.deepEqual(launches, [{ assetId: 'asset', initialPositionSeconds: 37, title: 'Fixture', presentation: 'fill', theme: payload, playbackSessionId, upNext: null }]);
      const reference = document.createElement('span');
      reference.style.color = expected.text;
      assert.equal(view.getByText('Preparing source').style.color, reference.style.color);
      if (follows) {
        assert.notDeepEqual(inside.theme, outer.theme);
        const before = inside.advancedAppearanceChoices;
        testing.act(() => {
          scheme = scheme === 'light' ? 'dark' : 'light';
          for (const listener of appearanceListeners) listener({ colorScheme: scheme });
        });
        assert.deepEqual(inside.theme, scheme === 'light' ? historical['projector-silver'] : historical.custom);
        assert.equal(inside.advancedAppearanceChoices, before);
        assert.equal(mounted, 1);
        assert.equal(launches.length, 1);
        testing.act(() => {
          scheme = scheme === 'light' ? 'dark' : 'light';
          for (const listener of appearanceListeners) listener({ colorScheme: scheme });
        });
      } else if (id === 'arctic-blue') {
        assert.equal(outer.theme.id, 'arctic-blue');
        assert.notDeepEqual(inside.theme, outer.theme);
      } else {
        assert.equal(inside, outer);
      }
      view.rerender(app(false));
      assert.equal(view.queryByText('Preparing source'), null);
      assert.equal(outer.effectiveAppearanceThemeId, id);
      assert.deepEqual(outer.theme, originalTheme);
      assert.equal(outer.advancedAppearanceChoices, appBefore.advancedAppearanceChoices);
      assert.deepEqual(reads, ['mobileThemePreferencesV3']);
      assert.deepEqual(writes, []);
      assert.deepEqual([...local], originalRecords);
    } finally {
      view.unmount();
    }
  }
});
