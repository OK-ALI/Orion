const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('P10.6-A3 completes theme-aware native player presentation across the six Orion themes', () => {
  const themeContext = read('src', 'context', 'ThemeContext.tsx');
  const surface = read('src', 'features', 'playback', 'OrionFinalizedPlayerActivitySurface.tsx');
  const bridge = read('src', 'features', 'downloads', 'nativeDownloadEngine.ts');
  const module = read('plugins', 'orion-cinema-webview-native', 'OrionDownloadEngineModule.kt');
  const activity = read('plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt');
  const overlay = read('src', 'components', 'player', 'PlayerStateOverlay.tsx');

  for (const themeId of [
    'midnight-premiere',
    'amoled',
    'mocha',
    'slate',
    'projector-silver',
    'custom',
  ]) {
    assert.match(themeContext, new RegExp(themeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(surface, /text: theme\.text/);
  assert.match(surface, /textSecondary: theme\.textSecondary/);
  assert.match(surface, /elevated: theme\.elevated/);
  assert.match(surface, /border: theme\.border/);
  assert.match(surface, /backgroundColor: theme\.background/);
  assert.doesNotMatch(surface, /backgroundColor: '#000'/);

  assert.match(bridge, /text: string/);
  assert.match(bridge, /textSecondary: string/);
  assert.match(bridge, /elevated: string/);
  assert.match(bridge, /border: string/);
  assert.match(bridge, /normalizeRgbaArgb/);
  assert.match(bridge, /border: normalizeRgbaArgb\(value\?\.border, '#1AFFFFFF'\)/);

  const launch = module.slice(
    module.indexOf('fun launchFinalizedPlayer('),
    module.indexOf('fun locateAsset('),
  );
  assert.match(launch, /themeText: String\?/);
  assert.match(launch, /themeTextSecondary: String\?/);
  assert.match(launch, /themeElevated: String\?/);
  assert.match(launch, /themeBorder: String\?/);
  assert.match(launch, /safeThemeText/);
  assert.match(launch, /safeThemeTextSecondary/);
  assert.match(launch, /safeThemeElevated/);
  assert.match(launch, /safeThemeBorder/);
  assert.doesNotMatch(launch, /Uri|content:\/\/|filePath|mediaDocument|mediaFile/);

  assert.match(activity, /EXTRA_THEME_TEXT/);
  assert.match(activity, /EXTRA_THEME_TEXT_SECONDARY/);
  assert.match(activity, /EXTRA_THEME_ELEVATED/);
  assert.match(activity, /EXTRA_THEME_BORDER/);
  assert.match(activity, /setTextColor\(chromeTextColor\)/);
  assert.match(activity, /setTextColor\(contentTextColor\)/);
  assert.match(activity, /setTextColor\(secondaryTextColor\)/);
  assert.match(activity, /chromeAccentColor = readableTint\(accentColor, chromeTextColor, dockOverBlack, dockOverWhite, 3\.0\)/);
  assert.match(activity, /val tint = contrastTextColor\(accentColor\)\s*foreground = glyph\(Glyph\.PLAY, 27, tint\)/);
  assert.match(activity, /background = buttonBackground\(accentColor, tint, 28\)/);
  assert.match(activity, /private fun dockActionScrim\(\): GradientDrawable = GradientDrawable\(\s*GradientDrawable\.Orientation\.TOP_BOTTOM,\s*intArrayOf\(\s*alphaColor\(chromeFillColor, 160\),\s*alphaColor\(chromeFillColor, 188\),\s*alphaColor\(chromeFillColor, 206\),/);
  assert.match(activity, /background = roundedBackground\(panelFillColor, borderColor, 16\)/);
  assert.match(activity, /cinematicChromeScrim\(top = true\)/);
  assert.match(activity, /cinematicChromeScrim\(top = false\)/);
  assert.match(activity, /if \(option\.selected\) panelSelectionColor\(\)/);
  assert.match(activity, /if \(contrast\(contentTextColor, tint\) >= 4\.5\) tint else panelFillColor/);
  assert.doesNotMatch(activity, /setBackgroundColor\(chromeFillColor\)/);
  assert.match(activity, /timelineTrackColor = readableTint\(chromeFillColor, chromeTextColor, dockOverBlack, dockOverWhite, 3\.0\)/);
  assert.match(activity, /private var subtitleBackground = "off"/);
  assert.match(activity, /"off" to "Off",\s*"low" to "Low",\s*"medium" to "Medium",\s*"high" to "High"/);
  assert.match(activity, /private fun applySubtitleAppearance\(\)/);
  assert.match(activity, /val backgroundAlpha = when \(subtitleBackground\)/);
  assert.match(activity, /"low" -> 126/);
  assert.match(activity, /"high" -> 238/);
  assert.match(activity, /"medium" -> 188/);
  assert.match(activity, /else -> 0/);
  assert.match(activity, /private var subtitleShadow = SubtitleShadow\.SOFT/);
  assert.match(activity, /SOFT\("Soft", 2\)/);
  assert.match(activity, /subtitleView\.setShadowLayer\(\s*dp\(subtitleShadow\.radiusDp\)\.toFloat\(\),/);
  assert.match(activity, /subtitleView\.background = if \(backgroundAlpha == 0\) null else roundedBackground\(\s*alphaColor\(panelFillColor, backgroundAlpha\),\s*borderColor,/);

  assert.match(overlay, /backgroundColor: theme\.elevated/);
  assert.match(overlay, /borderColor: theme\.border/);
  assert.match(overlay, /color=\{theme\.accent\}/);
  assert.match(overlay, /color: theme\.text/);
  assert.match(overlay, /color: theme\.textSecondary/);
});

test('Orion Cinema applies subtitle color and shadow through the existing appearance selectors', () => {
  const activity = read('plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt');
  assert.match(activity, /"color" -> pushPanel\(PlayerPanel\.SUBTITLE_COLOR, value\)/);
  assert.match(activity, /"shadow" -> pushPanel\(PlayerPanel\.SUBTITLE_SHADOW, value\)/);
  assert.match(activity, /PlayerPanel\.SUBTITLE_COLOR -> showSubtitleColorSelector\(\)/);
  assert.match(activity, /PlayerPanel\.SUBTITLE_SHADOW -> showSubtitleShadowSelector\(\)/);
  assert.match(activity, /AUTOMATIC\("Automatic", null\)/);
  assert.match(activity, /WHITE\("White", Color\.WHITE\)/);
  assert.match(activity, /WARM_YELLOW\("Warm yellow", Color\.rgb/);
  assert.match(activity, /LIGHT_CYAN\("Light cyan", Color\.rgb/);
  assert.match(activity, /OFF\("Off", 0\),\s*SOFT\("Soft", 2\),\s*STRONG\("Strong", 4\)/);
  assert.match(activity, /subtitleTextColor = SubtitleTextColor\.entries\.firstOrNull \{ it\.name == value \} \?: return@showChoicePanel\s*applySubtitleAppearance\(\)/);
  assert.match(activity, /subtitleShadow = SubtitleShadow\.entries\.firstOrNull \{ it\.name == value \} \?: return@showChoicePanel\s*applySubtitleAppearance\(\)/);
  assert.match(activity, /val textColor = subtitleTextColor\.color\s*\?: if \(backgroundAlpha == 0\) Color\.WHITE else contrastTextColor\(panelFillColor\)/);
  assert.match(activity, /subtitleView\.background = if \(backgroundAlpha == 0\) null/);
});

test('P10.6-A3 replaces blind subtitle and sizing cycling with explicit accessible selectors', () => {
  const activity = read('plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt');
  const preferences = read('src', 'features', 'playback', 'presentationPreferences.ts');

  const buildUi = activity.slice(
    activity.indexOf('private fun buildUi()'),
    activity.indexOf('private fun updateProgress()'),
  );

  const presentationControl = buildUi.slice(
    buildUi.indexOf('presentationView = dockButton()'),
    buildUi.indexOf('subtitleButton = dockButton()'),
  );
  assert.match(presentationControl, /setOnClickListener \{ openPanel\(PlayerPanel\.FIT, this\) \}/);
  assert.doesNotMatch(presentationControl, /presentation = when \(presentation\)/);

  const subtitleControl = buildUi.slice(
    buildUi.indexOf('subtitleButton = dockButton()'),
    buildUi.indexOf('lockView = dockButton()'),
  );
  assert.match(subtitleControl, /openPanel\(PlayerPanel\.SUBTITLES, this\)/);
  assert.doesNotMatch(subtitleControl, /selectedSubtitleIndex = if \(selectedSubtitleIndex/);

  assert.match(activity, /private fun showPresentationSelector\(focusKey: String\?\)/);
  assert.match(activity, /"fit" to "Fit"/);
  assert.match(activity, /"fill" to "Fill"/);
  assert.match(activity, /"stretch" to "Stretch"/);
  assert.match(activity, /private fun showSubtitleSelector\(focusKey: String\?\)/);
  assert.match(activity, /mutableListOf\("-1" to "Off"\)/);
  assert.match(activity, /friendlySubtitleLabel/);
  assert.match(activity, /"english" -> "CC EN"/);
  assert.match(activity, /"urdu" -> "CC UR"/);
  assert.match(activity, /"korean" -> "CC KO"/);
  assert.match(activity, /"japanese" -> "CC JA"/);
  assert.match(activity, /"chinese" -> "CC ZH"/);
  const rows = activity.slice(activity.indexOf('val isChoice = option.kind'), activity.indexOf('importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES', activity.indexOf('val isChoice = option.kind')));
  assert.match(rows, /glyph\(if \(option\.selected\) Glyph\.CHOICE_FILLED else Glyph\.CHOICE_RING, 14, indicatorTint\)/);
  assert.match(rows, /setCompoundDrawablesRelativeWithIntrinsicBounds\(bullet, null, chevron, null\)/);
  assert.match(rows, /isSelected = option\.selected/);
  assert.doesNotMatch(activity, /announceForAccessibility/);
  assert.match(
    activity,
    /sendAccessibilityEvent\(AccessibilityEvent\.TYPE_VIEW_SELECTED\)/,
  );

  const backPressed = activity.slice(
    activity.indexOf('override fun onBackPressed()'),
    activity.indexOf('override fun onSurfaceTextureAvailable'),
  );
  assert.match(backPressed, /selectorOverlay\.visibility == View\.VISIBLE/);
  assert.match(backPressed, /returnFromPanel\(\)/);

  assert.match(
    preferences,
    /const MODES = new Set<MobilePlayerPresentation>\(\['fit', 'fill', 'stretch', 'provider'\]\)/,
  );
});

test('P10.6-A3 makes the native landscape layout cutout-aware without touching playback ownership', () => {
  const activity = read('plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt');

  assert.match(activity, /setOnApplyWindowInsetsListener/);
  assert.match(activity, /private fun resolveSafeInsets\(insets: WindowInsets\): PlayerSafeInsets/);
  assert.match(activity, /WindowInsets\.Type\.systemBars\(\) or WindowInsets\.Type\.displayCutout\(\)/);
  assert.match(activity, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.R/);
  assert.match(activity, /@Suppress\("DEPRECATION"\)/);
  assert.match(activity, /insets\.displayCutout/);
  assert.match(activity, /safeInsetLeft/);
  assert.match(activity, /safeInsetRight/);
  assert.match(activity, /safeInsetTop/);
  assert.match(activity, /safeInsetBottom/);
  assert.match(activity, /subtitleView\.maxWidth/);
  assert.match(activity, /ellipsize = TextUtils\.TruncateAt\.END/);
  assert.match(activity, /leftMargin = safeInsetLeft \+ \(width - panelWidth\) \/ 2/);
  assert.match(activity, /rightMargin = safeInsetRight \+ dp\(12\)/);

  assert.match(activity, /val player = MediaPlayer\(\)/);
  assert.match(activity, /TextureView\(this\)/);
  assert.match(
    activity,
    /OrionDownloadArtifactManager\.resolveFinalizedPlayerAsset\(applicationContext, assetId\)/,
  );
  assert.match(activity, /player\.prepareAsync\(\)/);
  assert.match(
    activity,
    /private fun safePosition\(player: MediaPlayer\?\): Long \{\s*if \(!prepared \|\| player == null\) return 0L/,
  );
  assert.match(
    activity,
    /private fun safeDuration\(player: MediaPlayer\?\): Long \{\s*if \(!prepared \|\| player == null\) return 0L/,
  );
  assert.doesNotMatch(activity, /ExoPlayer|androidx\.media3|OrionFinalizedMediaSourceFactory/);
});

test('P10.6-A3 preserves seek, subtitle parsing, result bridge and asset-id-only media authority', () => {
  const activity = read('plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt');
  const bridge = read('src', 'features', 'downloads', 'nativeDownloadEngine.ts');

  const seekListener = activity.slice(
    activity.indexOf('setOnSeekBarChangeListener'),
    activity.indexOf('positionView = timeLabel()'),
  );
  const commit = activity.slice(
    activity.indexOf('private fun commitTimelineSeek('),
    activity.indexOf('private fun updateTimeLabels('),
  );
  assert.match(seekListener, /val player = mediaPlayer \?: return/);
  assert.match(seekListener, /commitTimelineSeek\(player, duration, seekBar\?\.progress \?: 0\)/);
  assert.match(commit, /OrionMediaPlayerSeekPolicy\.targetMs\(duration, progress, TIMELINE_PROGRESS_MAX\)/);
  assert.match(commit, /val playWhenSettled = pendingSeek\?\.playWhenSettled/);
  assert.match(commit, /player\.isPlaying/);
  assert.match(commit, /requestSeek\(player, target, playWhenSettled = playWhenSettled\)/);
  assert.match(activity, /MediaPlayer\.SEEK_CLOSEST_SYNC/);

  const subtitlePreparation = activity.slice(
    activity.indexOf('private fun prepareSubtitle('),
    activity.indexOf('private fun readBoundedText('),
  );
  assert.match(subtitlePreparation, /OrionPlayerSubtitleParser\.parse\(subtitle\.format, content\)/);
  assert.match(subtitlePreparation, /PreparedSubtitle\(subtitle\.id, subtitle\.label, subtitle\.isDefault, cues\)/);

  assert.match(activity, /\.putExtra\(RESULT_POSITION_MS, safePosition\(player\)\)/);
  assert.match(activity, /\.putExtra\(RESULT_DURATION_MS, safeDuration\(player\)\)/);
  assert.match(activity, /\.putExtra\(RESULT_COMPLETED, completed\)/);
  assert.match(activity, /\.putExtra\(RESULT_PRESENTATION, presentation\)/);

  const launch = bridge.slice(
    bridge.indexOf('export async function launchNativeFinalizedPlayerV1'),
    bridge.indexOf('export async function resolveNativeOfflinePlaybackV1'),
  );
  assert.match(launch, /assetId: string/);
  assert.doesNotMatch(launch, /uri:|filePath:|mediaDocument:|mediaFile:|subtitleContent:/);
});
