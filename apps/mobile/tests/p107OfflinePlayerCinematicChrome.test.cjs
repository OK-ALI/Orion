"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const player = fs.readFileSync(
  path.join(root, "plugins", "orion-cinema-webview-native", "OrionPlayerActivity.kt"),
  "utf8",
);

test("P10.7 Slice A gives the finalized offline player TextureView-safe cinematic chrome", () => {
  assert.match(player, /Keep the decoded TextureView pristine/);
  assert.match(player, /background = cinematicChromeScrim\(top = true\)/);
  assert.match(player, /background = cinematicChromeScrim\(top = false\)/);
  assert.match(player, /private fun cinematicChromeScrim\(top: Boolean\): GradientDrawable/);
  assert.match(player, /GradientDrawable\(GradientDrawable\.Orientation\.TOP_BOTTOM, colors\)/);
  assert.match(player, /Color\.TRANSPARENT/);
  assert.doesNotMatch(player, /RenderEffect|PixelCopy|textureView\.bitmap|setRenderEffect/);
  assert.doesNotMatch(player, /setBackgroundColor\(chromeFillColor\)/);
});

test("P10.7 Slice A quiets Offline identity and controls without hiding the existing actions", () => {
  assert.match(player, /offlineBadge = chromeLabel\("Offline", 12f\)/);
  assert.match(player, /background = filledShape\(alphaColor\(chromeFillColor, 212\), 8\)/);
  assert.match(player, /top\.addView\(back, LinearLayout\.LayoutParams\(dp\(44\), dp\(44\)\)\)/);
  assert.match(player, /val back = button\(""\)\.apply \{\s*setPadding\(0, 0, 0, 0\)\s*setChromeButtonSurface\(this, alphaColor\(chromeFillColor, 224\), 22\)\s*foreground = glyph\(Glyph\.BACK, 23\)\s*contentDescription = "Back"\s*setOnClickListener \{ finishWithPlaybackResult\(\) \}/);
  assert.match(player, /canvas\.translate\(bounds\.exactCenterX\(\), bounds\.exactCenterY\(\)\)/);
  assert.match(player, /Glyph\.BACK -> line\(canvas, 15f, 5\.5f, 9f, 12f, 15f, 18\.5f\)/);
  assert.match(player, /controls\.addView\(playPauseView, LinearLayout\.LayoutParams\(dp\(56\), dp\(56\)\)/);
  assert.match(player, /background = buttonBackground\(accentColor, tint, 28\)/);
  assert.match(player, /playPauseView\.foreground = glyph\(icon, 27, contrastTextColor\(accentColor\)\)/);
  assert.match(player, /dockActions = LinearLayout\(this\)\.apply \{\s*orientation = LinearLayout\.HORIZONTAL\s*gravity = Gravity\.CENTER_VERTICAL\s*setPadding\(0, dp\(2\), 0, dp\(2\)\)\s*background = dockActionScrim\(\)/);
  assert.match(player, /presentationView = dockButton\(\)[\s\S]*?openPanel\(PlayerPanel\.FIT, this\)/);
  assert.match(player, /subtitleButton = dockButton\(\)[\s\S]*?openPanel\(PlayerPanel\.SUBTITLES, this\)/);
});

test("P10.7 Slice A preserves playback, seek, subtitle and auto-hide ownership", () => {
  assert.match(player, /android\.media\.MediaPlayer/);
  assert.match(player, /TextureView/);
  assert.match(player, /private fun requestSeek\(/);
  assert.match(player, /OrionMediaPlayerSeekPolicy\.mode/);
  assert.match(player, /private fun updateSubtitle\(/);
  assert.match(player, /private fun showSubtitleSelector\(/);
  assert.match(player, /private fun showPresentationSelector\(/);
  assert.match(player, /private fun showChrome\(autoHide: Boolean = true\)/);
  assert.match(player, /private fun hideChrome\(\)/);
  assert.match(player, /CHROME_AUTO_HIDE_MS = 2_800L/);
  assert.match(player, /CHROME_FADE_MS = 180L/);
  assert.doesNotMatch(player, /Build\.MANUFACTURER|Build\.BRAND|Xiaomi|Redmi/);
});

test("Orion Cinema Settings and direct shortcuts use one native overlay and the existing selectors", () => {
  const declarations = player.match(/selectorOverlay = FrameLayout\(this\)/g);
  assert.equal(declarations?.length, 1);
  assert.match(player, /settingsView = dockButton\(\)[\s\S]*?openPanel\(PlayerPanel\.SETTINGS, this\)/);
  assert.match(player, /PlayerPanel\.SPEED -> showPlaybackSpeedSelector\(focusKey\)/);
  assert.match(player, /PlayerPanel\.AUDIO -> showAudioTrackSelector\(focusKey\)/);
  assert.match(player, /PlayerPanel\.SUBTITLES -> showSubtitleSelector\(focusKey\)/);
  assert.match(player, /PlayerPanel\.FIT -> showPresentationSelector\(focusKey\)/);
  assert.match(player, /if \(panelStack\.lastOrNull\(\) === entry\) onSelect\(option\.key\)/);
  assert.match(player, /renderPanel\(child\.parentKey\)/);
  assert.match(player, /val opener = panelOpener\?\.takeIf \{ it\.isShown \} \?: playPauseView/);
  assert.match(player, /restoreControlFocus\(opener\)/);
  assert.match(player, /View\.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS/);
  assert.doesNotMatch(player, /AlertDialog|DialogFragment|PopupWindow/);
});
