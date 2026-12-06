const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const activity = fs.readFileSync(
  path.join(root, 'plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt'),
  'utf8',
);

function section(start, end) {
  const startIndex = activity.indexOf(start);
  const endIndex = activity.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1, 'missing section start: ' + start);
  assert.notEqual(endIndex, -1, 'missing section end: ' + end);
  return activity.slice(startIndex, endIndex);
}

test('P10.7 F4 separates centered transport from the bounded bottom playback strip', () => {
  assert.match(
    activity,
    /val bottom = LinearLayout\(this\)\.apply \{\s*orientation = LinearLayout\.VERTICAL\s*setPadding\(dp\(18\), dp\(4\), dp\(18\), dp\(12\)\)/,
  );
  assert.match(
    activity,
    /dock\.addView\(LinearLayout\(this\)\.apply \{[\s\S]*?addView\(positionView\)\s*addView\(seekBar, LinearLayout\.LayoutParams\(0, dp\(48\), 1f\)\)\s*addView\(durationView\)/,
  );
  assert.match(activity, /bottom\.addView\(dock\)/);
  assert.match(activity, /dock\.addView\(dockActions\)/);
  assert.doesNotMatch(activity, /bottom\.addView\(controls/);

  const chrome = section(
    'chrome = FrameLayout(this).apply {',
    'root.addView(chrome, FrameLayout.LayoutParams(',
  );
  assert.match(
    chrome,
    /addView\(controls, FrameLayout\.LayoutParams\(\s*ViewGroup\.LayoutParams\.WRAP_CONTENT,\s*ViewGroup\.LayoutParams\.WRAP_CONTENT,\s*Gravity\.CENTER/,
  );

  const secondary = section(
    'dockActions = LinearLayout(this).apply {',
    'subtitleView = TextView(this).apply {',
  );
  assert.match(secondary, /listOf\(speedView, audioView, subtitleButton, presentationView, lockView, settingsView\)/);
  assert.match(secondary, /slot\.addView\(action, FrameLayout\.LayoutParams\([\s\S]*?Gravity\.CENTER,/);
  assert.match(secondary, /addView\(slot, LinearLayout\.LayoutParams\(0, ViewGroup\.LayoutParams\.WRAP_CONTENT, 1f\)\)/);
  assert.match(activity, /isSingleLine = true\s*minimumWidth = dp\(48\)\s*minimumHeight = dp\(48\)/);
  assert.match(activity, /val slotWidth = options\.maxOf/);
  assert.match(activity, /val preferredWidth = slotWidth \* options\.size/);
  assert.match(activity, /if \(slot\.visibility != visibility\) slot\.visibility = visibility/);
  assert.match(activity, /val compact = width > 0 && preferredWidth > width/);
  assert.match(activity, /val overflow = width > 0 && width < dp\(48\) \* options\.size/);
  assert.match(activity, /val actions = options \+ DockAction\(settingsView, Glyph\.SETTINGS, "Settings"\)/);
  assert.match(activity, /when \(view\) \{\s*settingsView -> overflow\s*lockView -> true\s*else -> !overflow \|\| index < slots - 2/);
});

test('Orion Cinema leaves the timeline surface transparent and keeps seek geometry stable for each title', () => {
  const dock = section('dock = LinearLayout(this).apply {', 'bottom.addView(dock)');
  assert.doesNotMatch(dock, /background\s*=/);
  const labels = section('private fun updateTimeLabels(', 'private fun showSeekPreview(');
  assert.match(labels, /if \(durationView\.text != total\) \{[\s\S]*?positionView\.setWidth\(kotlin\.math\.ceil\(positionView\.paint\.measureText\(total\)\)\.toInt\(\)\)/);
  assert.match(labels, /\}\s*if \(positionView\.text != elapsed\) positionView\.text = elapsed/);
  const timeLabel = section('private fun timeLabel()', 'private fun chromeLabel(');
  assert.match(timeLabel, /fontFeatureSettings = "tnum"/);
  assert.match(timeLabel, /setShadowLayer\([\s\S]*contrastTextColor\(chromeTextColor\)\)/);
});

test('P10.7 F4 keeps subtitles outside chrome and gives visible and hidden chrome distinct lower anchors', () => {
  const subtitleRootAdd = activity.indexOf('root.addView(subtitleView, FrameLayout.LayoutParams(');
  const chromeDeclaration = activity.indexOf('chrome = FrameLayout(this).apply {');
  assert.ok(subtitleRootAdd >= 0 && subtitleRootAdd < chromeDeclaration);

  const geometry = section(
    'private fun subtitleBottomMarginDp(): Int',
    'private fun applySubtitleAppearance()',
  );
  assert.match(
    geometry,
    /if \(chromeControlsVisible\) \{\s*when \(subtitlePosition\) \{\s*"low" -> 100\s*"high" -> 148\s*else -> 116/,
  );
  assert.match(
    geometry,
    /\} else \{\s*when \(subtitlePosition\) \{\s*"low" -> 32\s*"high" -> 84\s*else -> 52/,
  );
  assert.match(geometry, /var bottom = dp\(subtitleBottomMarginDp\(\)\) \+ safeInsetBottom/);
  assert.match(geometry, /val dockTop = boundsInRoot\(dock\)\.top/);
  assert.match(geometry, /bottom = max\(bottom, playerRoot\.height - occupiedTop \+ dp\(8\) \+ positionSpacing\)/);
  assert.match(geometry, /params\.bottomMargin = bottom/);
  assert.match(geometry, /private fun setChromeControlsVisible\(visible: Boolean\)/);
  assert.match(geometry, /chromeControlsVisible = visible\s*updateSubtitleGeometry\(\)/);
});

test('P10.7 F4 updates subtitle geometry across insets, preferences, chrome visibility, and lock state', () => {
  const insets = section(
    'root.setOnApplyWindowInsetsListener',
    'setContentView(root)',
  );
  assert.match(insets, /safeInsetBottom = resolvedInsets\.bottom/);
  assert.match(insets, /updateSubtitleGeometry\(\)/);

  const appearance = section(
    'private fun applySubtitleAppearance()',
    '@Suppress("DEPRECATION")',
  );
  assert.match(appearance, /updateSubtitleGeometry\(\)/);

  const lock = section('private fun setControlsLocked', 'private fun showUnlockAffordance');
  assert.match(lock, /chrome\.visibility = View\.INVISIBLE\s*setChromeControlsVisible\(false\)/);
  assert.match(lock, /showChrome\(\)/);

  const show = section('private fun showChrome', 'private fun hideChrome');
  assert.match(show, /chrome\.animate\(\)\.cancel\(\)\s*setChromeControlsVisible\(true\)\s*chrome\.visibility = View\.VISIBLE/);

  const hide = section('private fun hideChrome', 'private fun alphaColor');
  assert.match(
    hide,
    /if \(reducedMotion\) \{\s*chrome\.alpha = 0f\s*chrome\.visibility = View\.INVISIBLE\s*setChromeControlsVisible\(false\)/,
  );
  assert.match(
    hide,
    /withEndAction \{[\s\S]*chrome\.visibility = View\.INVISIBLE\s*setChromeControlsVisible\(false\)/,
  );
});

test('P10.7 F4 preserves MediaPlayer, TextureView, requestSeek ownership, and OEM-neutral behavior', () => {
  assert.match(activity, /class OrionPlayerActivity : Activity\(\), TextureView\.SurfaceTextureListener/);
  assert.match(activity, /private var mediaPlayer: MediaPlayer\? = null/);
  assert.match(activity, /private fun requestSeek\(player: MediaPlayer, targetMs: Long, playWhenSettled: Boolean\)/);

  const issueSeek = section('private fun issuePendingSeek', 'private fun handleSeekComplete');
  assert.match(issueSeek, /player\.seekTo\(request\.targetMs, MediaPlayer\.SEEK_CLOSEST_SYNC\)/);
  assert.match(issueSeek, /player\.seekTo\(request\.targetMs, MediaPlayer\.SEEK_CLOSEST\)/);
  const withoutIssuedSeek = activity.replace(issueSeek, '');
  assert.doesNotMatch(withoutIssuedSeek, /player\.seekTo\(/);
  assert.doesNotMatch(
    activity,
    /Build\.(?:MANUFACTURER|BRAND|MODEL)|\b(?:Xiaomi|Redmi|Samsung|OnePlus|Pixel)\b/i,
  );
});
