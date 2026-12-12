const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const activity = fs.readFileSync(
  path.join(root, 'plugins', 'orion-cinema-webview-native', 'OrionPlayerActivity.kt'),
  'utf8',
);

test('Orion Cinema keeps left brightness and right volume independent of horizontal scrubbing', () => {
  assert.match(activity, /audioManager = getSystemService\(Context\.AUDIO_SERVICE\) as AudioManager/);
  assert.match(activity, /override fun onScroll\(/);
  assert.match(activity, /abs\(totalY\) <= abs\(totalX\) \* 1\.15f/);
  assert.match(activity, /verticalGestureMode = if \(start\.x < root\.width \/ 2f\) "brightness" else "volume"/);
  assert.match(activity, /private fun applyBrightnessGesture\(verticalFraction: Float\)/);
  assert.match(activity, /attributes\.screenBrightness = brightness/);
  assert.match(activity, /private fun applyVolumeGesture\(verticalFraction: Float\)/);
  assert.match(activity, /audioManager\.setStreamVolume\(AudioManager\.STREAM_MUSIC, target, 0\)/);
  const onScroll = activity.slice(
    activity.indexOf('override fun onScroll('),
    activity.indexOf('override fun onDoubleTap', activity.indexOf('override fun onScroll(')),
  );
  assert.doesNotMatch(onScroll, /requestSeek\(|seekTo\(/);
  assert.doesNotMatch(activity, /Build\.MANUFACTURER|Build\.BRAND/);
});

test('Slice D keeps locked playback gesture-safe and exposes only temporary feedback', () => {
  const onScroll = activity.slice(
    activity.indexOf('override fun onScroll('),
    activity.indexOf('override fun onDoubleTap', activity.indexOf('override fun onScroll(')),
  );
  assert.match(onScroll, /if \(controlsLocked\)[\s\S]*showUnlockAffordance\(\)[\s\S]*return true/);
  assert.match(activity, /private val hideGestureFeedbackRunnable = Runnable \{ hideGestureFeedback\(\) \}/);
  assert.match(activity, /mainHandler\.postDelayed\(hideGestureFeedbackRunnable, GESTURE_FEEDBACK_HIDE_MS\)/);
  assert.match(activity, /GESTURE_FEEDBACK_HIDE_MS = 900L/);
  assert.match(activity, /if \(locked\) \{\s*finishSwipeSeek\(commit = false\)\s*hideSeekPreview\(\)\s*hideGestureHints\(\)\s*hideGestureFeedback\(immediate = true\)\s*verticalGestureMode = null/);
  assert.match(activity, /showGestureFeedback\(left = true, percent = \(brightness \* 100f\)\.toInt\(\)\)/);
  assert.match(activity, /showGestureFeedback\(left = false, percent = percent\)/);
  assert.match(activity, /gestureFeedbackView\.layoutParams = edgeOverlayParams\(left\)/);
  assert.match(activity, /addView\(gestureFeedbackValue, LinearLayout\.LayoutParams\(\s*ViewGroup\.LayoutParams\.WRAP_CONTENT,\s*ViewGroup\.LayoutParams\.WRAP_CONTENT,/);
  assert.match(activity, /gestureFeedbackShowing = true[\s\S]*?if \(reducedMotion\)/);
});

test('Slice D adds a thumb-following timestamp preview without changing seek ownership', () => {
  assert.match(activity, /seekPreviewView = chromeLabel\("", 12f\)/);
  assert.match(activity, /private fun showSeekPreview\(targetMs: Long\)/);
  assert.match(activity, /val seekBounds = boundsInRoot\(seekBar\)/);
  assert.match(activity, /val thumbCenter = seekBounds\.left \+ seekBar\.paddingLeft - seekBar\.thumbOffset \+ thumb\.bounds\.exactCenterX\(\)/);
  assert.match(activity, /seekPreviewView\.y = \(boundsInRoot\(dock\)\.top - seekPreviewView\.height - dp\(6\)\)\.toFloat\(\)/);
  assert.match(activity, /seekPreviewView\.x = \(thumbCenter - seekPreviewView\.width \/ 2f\)\.coerceIn\(minX, maxX\)/);
  assert.match(activity, /showSeekPreview\(target\)/);
  assert.match(activity, /hideSeekPreview\(\)/);
  const offsetStart = activity.indexOf('private fun seekByOffset(');
  const requestStart = activity.indexOf('private fun requestSeek(', offsetStart);
  assert.ok(offsetStart >= 0 && requestStart > offsetStart);
  assert.match(activity.slice(offsetStart, requestStart), /requestSeek\(player, target, playWhenSettled = playWhenSettled\)/);
});

test('horizontal swipe moves the timeline and time preview without dispatching decoder seeks on each move', () => {
  const scroll = activity.slice(
    activity.indexOf('override fun onScroll('),
    activity.indexOf('override fun onDoubleTap('),
  );
  assert.match(scroll, /if \(verticalGestureMode == null\) \{\s*val horizontalDrag = abs\(totalX\) >= dp\(SWIPE_SEEK_START_DP\)\.toFloat\(\) &&\s*abs\(totalX\) > abs\(totalY\) \* 1\.15f/);
  assert.match(scroll, /if \(swipeSeek != null \|\| \(horizontalDrag && beginSwipeSeek\(\)\)\)/);
  assert.match(scroll, /updateSwipeSeek\(totalX\)\s*return true/);
  const preview = activity.slice(
    activity.indexOf('private fun updateSwipeSeek('),
    activity.indexOf('private fun finishSwipeSeek('),
  );
  assert.match(preview, /\(swipe\.startMs \+ offset\)\.coerceIn\(0L, swipe\.durationMs - 1L\)/);
  assert.match(preview, /seekBar\.progress = timelineProgress\(swipe\.targetMs, swipe\.durationMs\)/);
  assert.match(preview, /updateTimeLabels\(swipe\.targetMs, swipe\.durationMs\)/);
  assert.match(preview, /showSeekPreview\(swipe\.targetMs\)/);
  assert.doesNotMatch(preview, /requestSeek|commitUserSeek|seekTo/);
  assert.match(activity, /if \(!trackingSeekBar && swipeSeek == null && duration > 0L\)/);
  assert.match(activity, /if \(controlsLocked \|\| !prepared \|\| seekingByUser \|\| swipeSeek != null\) return false/);
});

test('horizontal swipe commits once on release and cancels on interruption', () => {
  const touch = activity.slice(
    activity.indexOf('root.setOnTouchListener'),
    activity.indexOf('textureView = TextureView'),
  );
  assert.match(touch, /MotionEvent\.ACTION_POINTER_DOWN -> \{\s*multiplePointers = true\s*finishSwipeSeek\(commit = false\)/);
  assert.match(touch, /event\.actionMasked == MotionEvent\.ACTION_UP \|\| event\.actionMasked == MotionEvent\.ACTION_CANCEL/);
  assert.match(touch, /finishSwipeSeek\(commit = event\.actionMasked == MotionEvent\.ACTION_UP\)/);
  const finish = activity.slice(
    activity.indexOf('private fun finishSwipeSeek('),
    activity.indexOf('private fun updateTimeLabels('),
  );
  assert.match(finish, /val swipe = swipeSeek \?: return\s*swipeSeek = null\s*hideSeekPreview\(\)/);
  assert.match(finish, /commit && hostResumed && !isFinishing && hasWindowFocus\(\) && !controlsLocked && !trackingSeekBar/);
  assert.match(finish, /panelStack\.isEmpty\(\) && !accessibilityManager\.isTouchExplorationEnabled/);
  assert.match(finish, /commitUserSeek\(player, swipe\.targetMs\)/);
  assert.match(finish, /commitUserSeek\(player, OrionMediaPlayerSeekPolicy\.targetMs\(duration, progress, TIMELINE_PROGRESS_MAX\)\)/);
  assert.match(finish, /requestSeek\(player, target, playWhenSettled = playWhenSettled\)/);
  assert.match(activity, /override fun onPause\(\) \{\s*hostResumed = false\s*hideOfflineUpNext\(\)\s*finishSwipeSeek\(commit = false\)/);
  assert.match(activity, /override fun onWindowFocusChanged\(hasFocus: Boolean\) \{\s*super\.onWindowFocusChanged\(hasFocus\)\s*if \(!hasFocus\) \{\s*hideOfflineUpNext\(\)\s*finishSwipeSeek\(commit = false\)\s*\}/);
  assert.match(activity, /panelStack\.add\(PanelEntry\(page, parentKey\)\)\s*finishSwipeSeek\(commit = false\)/);
});

test('Slice D surfaces real buffering and delayed seek settlement with one subtle status overlay', () => {
  assert.match(activity, /playbackStatusSpinner = ProgressBar\(this\)/);
  assert.match(activity, /playbackStatusText = TextView\(this\)/);
  assert.match(activity, /private fun updatePlaybackStatus\(\)/);
  assert.match(activity, /buffering -> "Buffering…"/);
  assert.match(activity, /seekingLongEnough -> "Seeking…"/);
  assert.match(activity, /SEEKING_STATUS_DELAY_MS = 350L/);
  assert.match(activity, /OrionMediaPlayerSeekPolicy\.remainingMs\(request, SystemClock\.elapsedRealtime\(\)\)/);
  assert.match(activity, /MediaPlayer\.MEDIA_INFO_BUFFERING_START[\s\S]*buffering = true[\s\S]*updatePlaybackStatus\(\)/);
  assert.match(activity, /MediaPlayer\.MEDIA_INFO_BUFFERING_END[\s\S]*buffering = false[\s\S]*updatePlaybackStatus\(\)/);
  assert.match(activity, /updateSubtitle\(actualPosition\)\s*updateOfflineUpNext\(actualPosition, duration, player\)\s*updatePlaybackStatus\(\)/);
});

test('Slice D preserves MediaPlayer TextureView and the accepted Redmi-compatible seek core', () => {
  assert.match(activity, /val player = MediaPlayer\(\)/);
  assert.match(activity, /TextureView\(this\)/);
  assert.match(activity, /MediaPlayer\.SEEK_CLOSEST_SYNC/);
  assert.match(activity, /OrionMediaPlayerSeekPolicy\.beginObservation\([\s\S]*surfaceFrameGeneration/);
  assert.match(activity, /private fun requestSeek\(player: MediaPlayer, targetMs: Long, playWhenSettled: Boolean\)/);
  assert.doesNotMatch(activity, /ExoPlayer|androidx\.media3|RenderEffect|PixelCopy/);
});
