'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createGuideHarness, testing, React, dom } = require('./helpers/guideDomHarness.cjs');

test.afterEach(() => testing.cleanup());
test.after(() => dom.window.close());

const settingsGuidePath = path.resolve(__dirname, '../src/features/settings/SettingsGuide.tsx');
const accentHelperPath = path.resolve(__dirname, '../src/features/appearance/appearanceStudioContrast.ts');

function renderSettingsGuide(options = {}) {
  const h = createGuideHarness(options);
  h.unmount();
  if (options.glimpseFlags) {
    Object.assign(h.load(path.resolve(__dirname, '../src/features/glimpse/glimpseBuild.ts')), options.glimpseFlags);
  }
  const guideModule = h.load(settingsGuidePath);
  const makeElement = () => React.createElement(guideModule.SettingsGuide);
  const rendered = h.render(makeElement());
  return {
    ...h,
    guideModule,
    rendered,
    rerender: () => rendered.rerender(makeElement()),
    setTheme: (theme) => {
      h.env.theme = theme;
      rendered.rerender(makeElement());
    },
  };
}

const open = (h) => h.fireEvent.click(h.screen.getByRole('button', { name: 'Open Settings Guide' }));

const expectedSections = [
  'Navigate and organize Settings',
  'Local Profile, Google and Orion Cloud',
  'Read sync status',
  'Compare your Library copies',
  'Review a merge or replacement',
  'Disconnect and keep selected collections',
  'Appearance and themes',
  'App Icon',
  'Performance',
  'Home layout',
  'Accessibility and motion',
  'Notifications',
  'Updates',
  'Downloads and subtitles',
  'Glimpse',
];

test('Settings Guide uses the approved section order and header-aligned placement', () => {
  const h = renderSettingsGuide();
  const trigger = h.screen.getByRole('button', { name: 'Open Settings Guide' });
  const badge = h.screen.getByTestId('guide-badge-settings');
  const triggerStyle = getComputedStyle(trigger);
  const badgeStyle = getComputedStyle(badge);

  assert.equal(triggerStyle.minWidth, '44px');
  assert.equal(triggerStyle.minHeight, '44px');
  assert.equal(triggerStyle.marginTop, '0px');
  assert.equal(badgeStyle.width, '26px');
  assert.equal(badgeStyle.height, '26px');

  open(h);
  assert.deepEqual(h.screen.getAllByRole('heading').map(heading => heading.textContent), ['Settings Guide', ...expectedSections]);
  assert.ok(h.screen.getByText('Settings Guide'));
  assert.ok(h.screen.getByTestId('guide-scroll-settings'), 'the Settings manual must use the existing scrollable Guide sheet');
  assert.ok(h.screen.getByRole('button', { name: 'Got it' }));
  assert.equal(h.screen.getByRole('button', { name: 'Open Settings Guide' }).getAttribute('aria-expanded'), 'true');
  assert.deepEqual(h.events.routes, []);
  assert.deepEqual(h.events.writes, []);
  assert.deepEqual(h.events.network, []);
});


test('Settings Guide explains every App Icon choice and how to apply or re-pin', () => {
  const h = renderSettingsGuide();
  open(h);
  const heading = h.screen.getByRole('heading', { name: 'App Icon' });
  const section = heading.parentElement;
  for (const phrase of ['Orion Classic', 'Orion Nebula', 'Orion Minimal', 'Orion Layer', 'Orion Orbit', 'Orion Infinity',
    'Active', 'pending choice', 'Apply Icon', 'Android 13', 'launcher controls', 'pin Orion again']) {
    assert.ok(section.textContent.includes(phrase), phrase);
  }
});

test('Settings route hosts exactly one Guide in its existing page-header trailing slot', () => {
  const settingsRoutePath = path.resolve(__dirname, '../app/(tabs)/settings.tsx');
  const source = fs.readFileSync(settingsRoutePath, 'utf8');
  assert.match(source, /import \{ SettingsGuide \} from "\.\.\/\.\.\/src\/features\/settings\/SettingsGuide";/);
  assert.match(source, /trailing=\{<SettingsGuide \/>\}/);
  assert.equal((source.match(/<SettingsGuide \/>/g) || []).length, 1);
});

test('the canonical Discover Guide keeps its existing default portrait spacing', () => {
  const h = createGuideHarness();
  const trigger = h.screen.getByRole('button', { name: 'Open Discover Guide' });
  assert.equal(getComputedStyle(trigger).marginTop, '16px');
});

// JSDOM's getComputedStyle does not reliably resolve React Native Web's
// atomic font classes against its generic .css-text base shorthand. Inspect
// the emitted, element-matched atomic CSS declarations instead. This keeps
// the test tied to the rendered class tokens without pinning generated hashes.
function readAtomicCssDeclaration(node, property) {
  assert.ok(node && node.classList, `expected a rendered element for ${property}`);
  const declarations = [];
  let unreadableStylesheets = 0;
  const classPrefixByProperty = {
    'font-family': 'r-fontFamily-',
    'font-size': 'r-fontSize-',
    'line-height': 'r-lineHeight-',
    'font-weight': 'r-fontWeight-',
  };
  const classPrefix = classPrefixByProperty[property];
  assert.ok(classPrefix, `unsupported atomic typography property: ${property}`);

  const visitRules = (rules, stylesheetIndex) => {
    for (const rule of Array.from(rules || [])) {
      if (rule.style && typeof rule.selectorText === 'string') {
        for (const selector of rule.selectorText.split(',').map((value) => value.trim())) {
          const classMatch = /^\.([A-Za-z_][A-Za-z0-9_-]*)$/.exec(selector);
          if (!classMatch || !classMatch[1].startsWith(classPrefix) || !node.classList.contains(classMatch[1])) continue;
          const value = rule.style.getPropertyValue(property).trim();
          if (value) declarations.push({ selector, value, stylesheetIndex, cssText: rule.cssText });
        }
      }
      if (rule.cssRules) visitRules(rule.cssRules, stylesheetIndex);
    }
  };

  for (const [stylesheetIndex, stylesheet] of Array.from(document.styleSheets).entries()) {
    try {
      visitRules(stylesheet.cssRules, stylesheetIndex);
    } catch (_) {
      unreadableStylesheets += 1;
    }
  }

  const values = [...new Set(declarations.map((item) => item.value))];
  assert.ok(
    declarations.length > 0,
    `no emitted React Native Web atomic CSS rule declares ${property} for <${node.tagName}> classes "${node.className}"; unreadable stylesheets: ${unreadableStylesheets}`,
  );
  assert.equal(
    values.length,
    1,
    `expected one unambiguous atomic CSS value for ${property}; found ${JSON.stringify(declarations)}`,
  );
  return values[0];
}

test('Settings Guide emits the existing typography in its rendered atomic CSS rules', () => {
  const h = renderSettingsGuide();
  open(h);
  const sheet = h.screen.getByTestId('guide-sheet-settings');
  const findRenderedText = (expectedText) => {
    const matches = [...sheet.querySelectorAll('[dir="auto"]')]
      .filter((node) => node.textContent.trim() === expectedText);
    assert.equal(matches.length, 1, `expected exactly one rendered Guide text node for "${expectedText}"`);
    return matches[0];
  };
  const title = findRenderedText('Settings Guide');
  const sectionTitle = findRenderedText('Local Profile, Google and Orion Cloud');
  const body = h.screen.getByTestId('guide-body-settings-account');

  assert.equal(readAtomicCssDeclaration(title, 'font-family'), 'Outfit');
  assert.equal(readAtomicCssDeclaration(title, 'font-size'), '24px');
  assert.equal(readAtomicCssDeclaration(title, 'line-height'), '32px');
  assert.equal(readAtomicCssDeclaration(title, 'font-weight'), '700');
  assert.equal(readAtomicCssDeclaration(sectionTitle, 'font-family'), 'Inter');
  assert.equal(readAtomicCssDeclaration(sectionTitle, 'font-size'), '16px');
  assert.equal(readAtomicCssDeclaration(sectionTitle, 'line-height'), '24px');
  assert.equal(readAtomicCssDeclaration(sectionTitle, 'font-weight'), '700');
  assert.equal(readAtomicCssDeclaration(body, 'font-family'), 'Inter');
  assert.equal(readAtomicCssDeclaration(body, 'font-size'), '15px');
  assert.equal(readAtomicCssDeclaration(body, 'line-height'), '23px');
});

for (const themeId of ['midnight-premiere', 'amoled', 'mocha', 'slate', 'projector-silver', 'custom']) {
  test(`Settings Guide uses readable semantic accent and bold emphasis in ${themeId}`, () => {
    const h = renderSettingsGuide({ themeId });
    open(h);
    const accentHelper = h.load(accentHelperPath);
    const expectedAccent = accentHelper.studioAccentForeground(h.env.theme, h.env.theme.elevated);
    const runs = [...document.querySelectorAll('[data-testid^="guide-run-settings-"]')];
    const boldRuns = runs.filter((node) => getComputedStyle(node).fontWeight === '700');
    const accentRuns = runs.filter((node) => getComputedStyle(node).color === toRgb(expectedAccent));

    assert.ok(boldRuns.length > 0, 'key phrases should use the existing bold emphasis style');
    assert.ok(accentRuns.length > 0, 'selected control names should use the current theme accent with readable contrast');
    assert.ok(runs.some((node) => node.textContent === 'Appearance Studio'));
    assert.deepEqual(h.events.writes, []);
    assert.deepEqual(h.events.network, []);
  });
}


test('Arctic Blue uses its active Orion accent in the Settings Guide', () => {
  const h = renderSettingsGuide();
  const themeContextPath = path.resolve(__dirname, '../src/context/ThemeContext.tsx');
  const themeContext = h.load(themeContextPath);
  const arcticBlue = themeContext.ARCTIC_BLUE_THEME;
  h.setTheme(arcticBlue);
  open(h);
  const accentHelper = h.load(accentHelperPath);
  const expectedAccent = accentHelper.studioAccentForeground(arcticBlue, arcticBlue.elevated);
  const runs = [...document.querySelectorAll('[data-testid^="guide-run-settings-"]')];
  assert.ok(runs.some((node) => getComputedStyle(node).color === toRgb(expectedAccent)));
});


test('Custom Light and adaptive Custom Dark palettes supply their own Guide accent', async () => {
  const h = renderSettingsGuide();
  const themeContext = h.load(path.resolve(__dirname, '../src/context/ThemeContext.tsx'));
  const inherited = { accent: null, background: null, surface: null, text: null, border: null };
  const choices = {
    manualTheme: 'midnight-premiere',
    lightTheme: 'custom-light',
    darkTheme: 'custom',
    followSystem: true,
    custom: {
      light: { ...inherited },
      dark: { colors: { ...inherited }, rendering: 'adaptive' },
    },
  };

  for (const profile of ['custom-light', 'custom']) {
    const profileTheme = themeContext.resolveAppliedAppearancePalette(profile, choices);
    h.setTheme(profileTheme);
    open(h);
    const accentHelper = h.load(accentHelperPath);
    const expectedAccent = accentHelper.studioAccentForeground(profileTheme, profileTheme.elevated);
    const runs = [...document.querySelectorAll('[data-testid^="guide-run-settings-"]')];
    assert.ok(runs.some((node) => getComputedStyle(node).color === toRgb(expectedAccent)), `${profile} should supply the Guide accent`);
    h.fireEvent.click(h.screen.getByRole('button', { name: 'Got it' }));
    await h.waitFor(() => assert.ok(!h.screen.queryByText('Settings Guide')));
  }
});

test('custom accent changes the Guide emphasis without hard-coded palette colors', () => {
  const h = renderSettingsGuide({ themeId: 'custom' });
  const customTheme = {
    ...h.themes.custom,
    accent: '#00FF00',
    accentSoft: 'rgba(0,255,0,0.16)',
  };
  h.setTheme(customTheme);
  open(h);
  const accentHelper = h.load(accentHelperPath);
  const expectedAccent = accentHelper.studioAccentForeground(customTheme, customTheme.elevated);
  const runs = [...document.querySelectorAll('[data-testid^="guide-run-settings-"]')];
  assert.ok(runs.some((node) => getComputedStyle(node).color === toRgb(expectedAccent)));
  assert.equal(getComputedStyle(h.screen.getByTestId('guide-sheet-settings')).borderTopColor, toRgb('#00FF00'));
});

test('the long Settings Guide includes active Settings topics without inventing reserved sections', () => {
  const h = renderSettingsGuide();
  open(h);
  const account = h.screen.getByTestId('guide-body-settings-account').textContent;
  const appearance = h.screen.getByTestId('guide-body-settings-appearance').textContent;
  const notifications = h.screen.getByTestId('guide-body-settings-notifications').textContent;
  const downloads = h.screen.getByTestId('guide-body-settings-downloads').textContent;
  const glimpse = h.screen.getByTestId('guide-body-settings-glimpse').textContent;

  for (const label of ['My List', 'Watched', 'Viewing Activity', 'Continue with Google', 'Connect Orion Cloud']) assert.ok(account.includes(label));
  for (const label of ['Projector Silver', 'Arctic Blue', 'Midnight Premiere', 'Custom Light', 'Custom Dark', 'Appearance Studio']) assert.ok(appearance.includes(label));
  for (const label of ['New movies', 'New series', 'New episodes', 'Anime releases', 'Upcoming reminders', 'My List releases', 'Orion updates', 'Sync alerts', 'Back online', 'Playback issues', 'Downloads', 'Quiet hours']) assert.ok(notifications.includes(label));
  for (const label of ['Best available', '1080p', '720p', '480p', 'SubDL', 'Wyzie', 'Maximum subtitles per download', 'None to skip subtitle selection, or set a limit of 1 or 2. The default is 2.', 'If two are already attached, remove one before adding another.']) assert.ok(downloads.includes(label), label);
  for (const label of ['Start muted', 'Auto-advance', 'Ambient glow', 'Remember my place']) assert.ok(glimpse.includes(label));

  const fullText = h.screen.getByTestId('guide-sheet-settings').textContent;
  for (const reserved of ['Sync settings', 'Playback settings', 'Connect settings']) assert.ok(!fullText.includes(reserved));
});

test('Settings Guide explains the real sync statuses and the Device, Account and Cloud destinations', () => {
  const h = renderSettingsGuide({ reduced: true });
  open(h);
  const body = id => h.screen.getByTestId('guide-body-settings-' + id).textContent;
  const status = body('sync-status');
  const labels = h.load(settingsGuidePath).SETTINGS_GUIDE.sections.find(section => section.id === 'sync-status').body;
  assert.deepEqual(labels.filter(run => run.emphasis === 'strong').map(run => run.text),
    ['Set up', 'Checking', 'Syncing', 'Synced', 'Paused', 'Offline', 'Needs review', 'Saved on this device', 'Available offline']);
  assert.match(status, /Auto sync or use Sync now when available/);
  assert.match(body('compare'), /Device only is your independent Local Profile\. Account is the signed-in account’s Library on this device\. Cloud is the Orion Cloud copy/);
  assert.match(body('compare'), /stored entries.*exact episodes, plus active resume positions/s);
  assert.match(body('compare'), /View comparison details.*Compare again.*Finish previous library update/s);
  assert.match(body('library-choices'), /Merge Libraries combines eligible records into Account and Cloud.*review the verified removals/s);
  assert.match(body('library-choices'), /Use Cloud Library replaces the Account Library on this device with the Cloud copy\. Use Device Library replaces Account and Cloud with the independent Device Library/);
  assert.match(body('library-choices'), /Library → \?/);
  assert.match(body('disconnect'), /Disconnect Google stops Cloud sync on this device and switches to your independent Local Profile/);
  assert.match(body('disconnect'), /Disconnect Orion Cloud stops Cloud sync and keeps Google and the Account Library active on this device/);
  assert.match(body('disconnect'), /follow the retry message.*review the current selections/is);
  assert.doesNotMatch(body('compare'), /\b\d[\d,]*\b/);
});

test('Settings Guide advertises Glimpse only when the Settings availability predicate is enabled', () => {
  for (const [production, preview] of [[true, false], [false, true], [false, false]]) {
    const h = renderSettingsGuide({ reduced: true, glimpseFlags: {
      GLIMPSE_PRODUCTION_ENABLED: production,
      GLIMPSE_INTERNAL_PREVIEW: preview,
    }});
    open(h);
    const architecture = h.load(path.resolve(__dirname, '../src/features/settings/settingsArchitecture.ts'));
    const visible = architecture.MOBILE_ACTIVE_SETTINGS_SECTIONS.some(section => section.id === 'glimpse');
    assert.equal(Boolean(h.screen.queryByRole('heading', { name: 'Glimpse' })), visible);
    assert.equal(visible, production || preview);
    assert.doesNotMatch(h.screen.getByTestId('guide-sheet-settings').textContent, /only when Glimpse Preview/);
    h.rendered.unmount();
  }
});

test('Settings Guide closes through Got it and restores focus without changing Settings state', async () => {
  const h = renderSettingsGuide();
  const trigger = h.screen.getByRole('button', { name: 'Open Settings Guide' });
  h.act(() => trigger.focus());
  open(h);
  h.fireEvent.click(h.screen.getByRole('button', { name: 'Got it' }));
  await h.waitFor(() => assert.ok(!h.screen.queryByText('Settings Guide')));
  await h.waitFor(() => assert.ok(document.activeElement === trigger));
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(h.events.routes, []);
  assert.deepEqual(h.events.writes, []);
  assert.deepEqual(h.events.network, []);
});

function toRgb(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
  return `rgb(${channels.join(', ')})`;
}

test('Settings Guide distinguishes device copy, Cloud setup, local replacement and interrupted recovery', () => {
  const h = renderSettingsGuide();
  open(h);
  const body = id => h.screen.getByTestId('guide-body-settings-' + id).textContent;
  assert.match(body('account'), /Keep Libraries Separate.*Copy Device Library.*on this device.*existing account opens its own Library.*Connect Orion Cloud is a separate step/s);
  assert.match(body('sync-status'), /Check each collection in Account separately/);
  assert.match(body('compare'), /Previously removed.*deletion.*comparison expires, you can still read it.*Before making changes, choose Compare again/s);
  assert.match(body('library-choices'), /removed from Account and Cloud.*Review playback marker.*can’t restore.*Don’t clear app data/s);
  assert.match(body('disconnect'), /Save & Sign Out.*Save & Disconnect.*Replace & Sign Out and Replace & Disconnect overwrite the selected local collections.*without saving/s);
});
