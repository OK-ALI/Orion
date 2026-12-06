package com.okali.orion.playback

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.SurfaceTexture
import android.graphics.Typeface
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.io.FileInputStream
import org.json.JSONObject
import java.io.InputStream
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong

data class OrionFinalizedPlayerProgress(
  val assetId: String,
  val playbackSessionId: String,
  val state: String,
  val playing: Boolean,
  val positionMs: Long,
  val durationMs: Long,
  val presentation: String,
  val code: String? = null,
  val message: String? = null,
)

internal object OrionOfflineUpNextLayout {
  const val PLAY_WEIGHT = 2
  const val CANCEL_WEIGHT = 1
  private const val TOTAL_ACTION_WEIGHT = PLAY_WEIGHT + CANCEL_WEIGHT

  data class Geometry(
    val artworkWidth: Int,
    val artworkBesideCopy: Boolean,
    val actionsBesideEachOther: Boolean,
    val playWidth: Int,
  )

  fun measure(
    contentWidth: Int,
    copyWidth: Int,
    artworkGap: Int,
    minArtworkWidth: Int,
    maxArtworkWidth: Int,
    touchSize: Int,
    actionGap: Int,
    hasArtwork: Boolean,
  ): Geometry {
    val sideWidth = min(maxArtworkWidth, contentWidth - copyWidth - artworkGap)
    val artworkBesideCopy = hasArtwork && sideWidth >= minArtworkWidth
    val artworkWidth = when {
      !hasArtwork -> 0
      artworkBesideCopy -> sideWidth
      else -> min(contentWidth, maxArtworkWidth)
    }
    val actionWidth = contentWidth - actionGap
    val actionsBesideEachOther = actionWidth >= TOTAL_ACTION_WEIGHT * touchSize
    val playWidth = if (actionsBesideEachOther) actionWidth * PLAY_WEIGHT / TOTAL_ACTION_WEIGHT else contentWidth
    return Geometry(artworkWidth, artworkBesideCopy, actionsBesideEachOther, playWidth)
  }
}

/** Session-local media clock and single owner of an Up Next verification. */
internal class OrionOfflineUpNextSession {
  var remainingSeconds: Int? = null
    private set
  var drawn = false
    private set
  var pending = false
    private set
  private var cancelled = false
  private var generation = 0L

  fun update(timeLeftMs: Long, settled: Boolean, advancing: Boolean) {
    if (cancelled || !settled || timeLeftMs !in 0L..20_000L) {
      hide()
    } else if (!pending && timeLeftMs > 0 && (remainingSeconds == null || advancing)) {
      remainingSeconds = ((timeLeftMs + 999) / 1_000).toInt()
    }
  }

  fun markDrawn() {
    if (!cancelled && remainingSeconds != null) drawn = true
  }

  fun hide() {
    if (remainingSeconds != null || pending) generation++
    remainingSeconds = null
    drawn = false
    pending = false
  }

  fun cancel() {
    hide()
    cancelled = true
  }

  fun claim(finished: Boolean): Long? {
    if (cancelled || !drawn || pending || remainingSeconds == null) return null
    if (finished) remainingSeconds = 0
    pending = true
    return ++generation
  }

  fun finish(attempt: Long, verified: Boolean): Boolean {
    if (!pending || attempt != generation) return false
    cancel()
    return verified
  }
}

class OrionPlayerActivity : Activity(), TextureView.SurfaceTextureListener {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val resolver = Executors.newSingleThreadExecutor()
  private lateinit var textureView: TextureView
  private lateinit var titleView: TextView
  private lateinit var rewindView: TextView
  private lateinit var playPauseView: TextView
  private lateinit var forwardView: TextView
  private lateinit var positionView: TextView
  private lateinit var durationView: TextView
  private lateinit var seekBar: SeekBar
  private lateinit var speedView: TextView
  private lateinit var audioView: TextView
  private lateinit var presentationView: TextView
  private lateinit var subtitleButton: TextView
  private lateinit var lockView: TextView
  private lateinit var settingsView: TextView
  private lateinit var unlockView: TextView
  private lateinit var subtitleView: TextView
  private lateinit var seekPreviewView: TextView
  private lateinit var brightnessHint: TextView
  private lateinit var volumeHint: TextView
  private lateinit var gestureFeedbackView: LinearLayout
  private lateinit var gestureFeedbackValue: TextView
  private lateinit var gestureFeedbackTrack: FrameLayout
  private lateinit var gestureFeedbackFill: View
  private var gestureFeedbackLeft: Boolean? = null
  private var gestureFeedbackShowing = false
  private var gestureHintsShown = false
  private lateinit var playbackStatusOverlay: LinearLayout
  private lateinit var playbackStatusSpinner: ProgressBar
  private lateinit var playbackStatusText: TextView
  private lateinit var audioManager: AudioManager
  private lateinit var playerRoot: FrameLayout
  private lateinit var chrome: FrameLayout
  private lateinit var playerHeader: View
  private lateinit var transport: View
  private lateinit var dock: LinearLayout
  private lateinit var dockActions: LinearLayout
  private lateinit var selectorOverlay: FrameLayout
  private lateinit var accessibilityManager: AccessibilityManager
  private val panelStack = mutableListOf<PanelEntry>()
  private var panelOpener: View? = null
  private var panelOnRight = false
  private var previewGeneration = 0
  private var playAction = "Play"
  private var mediaPlayer: MediaPlayer? = null
  private var renderSurface: Surface? = null
  private var prepared = false
  private var completed = false
  private var released = false
  private var resumeAfterPause = false
  private var seekingByUser = false
  private var trackingSeekBar = false
  private var swipeSeek: SwipeSeek? = null
  private var hostResumed = false
  private var playerGeneration = 0L
  private var seekGeneration = 0L
  private var pendingSeek: OrionMediaPlayerSeekPolicy.Request? = null
  private var issuedSeek: OrionMediaPlayerSeekPolicy.IssuedAttempt? = null
  private var seekObservation: OrionMediaPlayerSeekPolicy.Observation? = null
  private var seekObservationRunnable: Runnable? = null
  private var surfaceFrameGeneration = 0L
  private var videoWidth = 0
  private var videoHeight = 0
  private var presentation = "fit"
  private var playbackSpeed = 1.0f
  private var audioTracks: List<EmbeddedAudioTrack> = emptyList()
  private var selectedAudioTrackIndex = -1
  private var controlsLocked = false
  private var verticalGestureMode: String? = null
  private var gestureStartBrightness = 0.5f
  private var gestureStartVolume = 0
  private var subtitleTracks: List<PreparedSubtitle> = emptyList()
  private var selectedSubtitleIndex = -1
  private var subtitleTextSize = "medium"
  private var subtitleTextColor = SubtitleTextColor.AUTOMATIC
  private var subtitleShadow = SubtitleShadow.SOFT
  private var subtitleBackground = "off"
  private var subtitlePosition = "standard"
  private var lastSubtitleText: String? = null
  private var requestedAssetId = ""
  private var playbackSessionId = ""
  private val upNext = OrionOfflineUpNextSession()
  private var successor: OfflineSuccessor? = null
  private var successorVerified = false
  private var upNextHost: FrameLayout? = null
  private var upNextPanel: LinearLayout? = null
  private var upNextClock: TextView? = null
  private var upNextPlay: TextView? = null

  private data class OfflineSuccessor(
    val assetId: String,
    val title: String,
    val season: Int,
    val episode: Int,
    val artwork: String,
  )
  private var accentColor = Color.rgb(229, 9, 20)
  private var contentTextColor = Color.rgb(244, 241, 246)
  private var secondaryTextColor = Color.rgb(181, 174, 186)
  private var chromeFillColor = 0xC7030308.toInt()
  private var panelFillColor = Color.rgb(16, 14, 23)
  private var borderColor = 0x1AFFFFFF
  private var chromeTextColor = Color.WHITE
  private var chromeAccentColor = Color.WHITE
  private var timelineTrackColor = Color.GRAY
  private var reducedMotion = false
    get() = field || try {
      Settings.Global.getString(contentResolver, Settings.Global.TRANSITION_ANIMATION_SCALE)
        ?.replace(',', '.')?.toFloatOrNull() == 0f
    } catch (_: Throwable) { true }
  private var safeInsetLeft = 0
  private var safeInsetTop = 0
  private var safeInsetRight = 0
  private var safeInsetBottom = 0
  private var chromeControlsVisible = true
  private var buffering = false
  private var lastProgressPublishedAt = 0L

  private val progressTicker = object : Runnable {
    override fun run() {
      if (released || !prepared) return
      updateProgress()
      if (!released && prepared) mainHandler.postDelayed(this, 250L)
    }
  }

  private val hideChromeRunnable = Runnable {
    if (!accessibilityManager.isTouchExplorationEnabled) hideChrome()
  }
  private val hideUnlockRunnable = Runnable {
    if (!accessibilityManager.isTouchExplorationEnabled) hideUnlockAffordance()
  }
  private val hideGestureFeedbackRunnable = Runnable { hideGestureFeedback() }
  private val hideGestureHintsRunnable = Runnable { hideGestureHints() }
  private val seekTimeoutRunnable = Runnable { finishPendingSeekFromTimeout() }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    enterImmersiveMode()
    applyPresentationThemeFromIntent()
    buildUi()

    val assetId = intent.getStringExtra(EXTRA_ASSET_ID).orEmpty().trim()
    requestedAssetId = assetId
    playbackSessionId = intent.getStringExtra(EXTRA_PLAYBACK_SESSION_ID).orEmpty()
    successor = readOfflineSuccessor()
    val initialPositionMs = intent.getLongExtra(EXTRA_INITIAL_POSITION_MS, 0L).coerceAtLeast(0L)
    presentation = intent.getStringExtra(EXTRA_PRESENTATION).orEmpty().lowercase()
      .takeIf { it in setOf("fit", "fill", "stretch") } ?: "fit"
    titleView.text = intent.getStringExtra(EXTRA_TITLE).orEmpty().trim().ifBlank { "Orion Player" }
    updatePresentationLabel()

    if (!assetId.matches(Regex("^[A-Za-z0-9._:-]{1,140}$"))) {
      fail("orion-player-asset-invalid", "Offline download identity is invalid.")
      return
    }
    publishProgress("preparing", force = true)

    resolver.execute {
      val resolution = try {
        OrionDownloadArtifactManager.resolveFinalizedPlayerAsset(applicationContext, assetId)
      } catch (_: Throwable) {
        OrionOfflinePlayerResolution(
          stage = "asset-validation",
          code = "orion-player-asset-validation-failed",
          message = "Orion could not validate this finalized download.",
        )
      }
      val asset = resolution.asset
      if (asset == null) {
        runOnUiThread {
          fail(
            resolution.code ?: "orion-player-asset-invalid",
            resolution.message ?: "Orion could not open this finalized download.",
          )
        }
        return@execute
      }
      val preparedSubtitles = asset.subtitles.mapNotNull { prepareSubtitle(it) }
      val next = successor
      runOnUiThread {
        if (released) return@runOnUiThread
        subtitleTracks = preparedSubtitles
        selectedSubtitleIndex = preparedSubtitles.indexOfFirst { it.isDefault }
        updateSubtitleButton()
        openPlayer(asset, initialPositionMs)
        if (next != null) resolver.execute {
          if (!verifyOfflineSuccessor(next)) return@execute
          val artwork = loadSuccessorArtwork(next.artwork)
          runOnUiThread {
            if (released || isFinishing || completed) return@runOnUiThread
            successorVerified = true
            buildOfflineUpNext(next, artwork)
          }
        }
      }
    }
  }

  override fun onResume() {
    super.onResume()
    hostResumed = true
    enterImmersiveMode()
    val player = mediaPlayer
    if (prepared && pendingSeek == null && resumeAfterPause && player != null && !player.isPlaying) {
      try { player.start() } catch (_: Throwable) { Unit }
      resumeAfterPause = false
    }
    if (prepared) {
      publishProgress(currentPlaybackState(), force = true)
      showChrome()
    }
  }

  override fun onPause() {
    hostResumed = false
    hideOfflineUpNext()
    finishSwipeSeek(commit = false)
    val player = mediaPlayer
    val playing = prepared && try { player?.isPlaying == true } catch (_: Throwable) { false }
    resumeAfterPause = playing || pendingSeek?.playWhenSettled == true
    if (playing) {
      try { player?.pause() } catch (_: Throwable) { Unit }
    }
    if (prepared && !completed && !isFinishing) publishProgress("paused", force = true)
    hideGestureHints()
    hideGestureFeedback(immediate = true)
    if (::chrome.isInitialized) showChrome(autoHide = false)
    super.onPause()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (!hasFocus) {
      hideOfflineUpNext()
      finishSwipeSeek(commit = false)
    }
  }

  override fun onDestroy() {
    hideOfflineUpNext()
    released = true
    mainHandler.removeCallbacksAndMessages(null)
    resolver.shutdownNow()
    releasePlayer()
    super.onDestroy()
  }

  @Deprecated("Deprecated in Android")
  override fun onBackPressed() {
    if (controlsLocked) {
      setControlsLocked(false)
      return
    }
    if (::selectorOverlay.isInitialized && selectorOverlay.visibility == View.VISIBLE) {
      returnFromPanel()
      return
    }
    if (upNextPanel?.visibility == View.VISIBLE) {
      cancelOfflineUpNext()
      return
    }
    finishWithPlaybackResult()
  }

  override fun onSurfaceTextureAvailable(surfaceTexture: SurfaceTexture, width: Int, height: Int) {
    renderSurface?.release()
    renderSurface = Surface(surfaceTexture)
    mediaPlayer?.setSurface(renderSurface)
    applyVideoTransform()
  }

  override fun onSurfaceTextureSizeChanged(surfaceTexture: SurfaceTexture, width: Int, height: Int) {
    applyVideoTransform()
  }

  override fun onSurfaceTextureDestroyed(surfaceTexture: SurfaceTexture): Boolean {
    mediaPlayer?.setSurface(null)
    renderSurface?.release()
    renderSurface = null
    return true
  }

  override fun onSurfaceTextureUpdated(surfaceTexture: SurfaceTexture) {
    if (surfaceFrameGeneration < Long.MAX_VALUE) surfaceFrameGeneration += 1L
  }

  private fun openPlayer(asset: OrionOfflinePlayerAsset, initialPositionMs: Long) {
    releasePlayer()
    playerGeneration += 1L
    val player = MediaPlayer()
    mediaPlayer = player
    player.setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
        .build(),
    )
    player.setOnPreparedListener {
      prepared = true
      refreshAudioTracks(it)
      val duration = safeDuration(it)
      val target = initialPositionMs.coerceIn(0L, max(0L, duration - 1L))
      mainHandler.removeCallbacks(progressTicker)
      mainHandler.post(progressTicker)
      if (playbackSpeed != 1.0f) applyPlaybackSpeed(it, playbackSpeed)
      if (target > 0L) {
        requestSeek(it, target, playWhenSettled = true)
      } else {
        it.start()
        showPlayAction("Pause")
        updateProgress()
        publishProgress("playing", force = true)
        showChrome()
      }
    }
    player.setOnSeekCompleteListener { completedPlayer -> handleSeekComplete(completedPlayer) }
    player.setOnCompletionListener { completedPlayer ->
      if (completedPlayer !== mediaPlayer || released || isFinishing || completed) return@setOnCompletionListener
      val naturalEnd = prepared && hostResumed && hasWindowFocus() &&
        !seekingByUser && pendingSeek == null && swipeSeek == null
      completed = true
      showPlayAction("Replay")
      updateProgress()
      publishProgress("ended", force = true)
      // A seek to the last frame and a hidden card cannot claim an automatic handoff.
      if (naturalEnd && beginOfflineHandoff(naturalEnd = true)) return@setOnCompletionListener
      if (upNext.pending) return@setOnCompletionListener
      finishWithPlaybackResult(naturalCompletion = naturalEnd)
    }
    player.setOnVideoSizeChangedListener { _, width, height ->
      videoWidth = width
      videoHeight = height
      applyVideoTransform()
    }
    player.setOnInfoListener { _, what, _ ->
      when (what) {
        MediaPlayer.MEDIA_INFO_BUFFERING_START -> {
          buffering = true
          updatePlaybackStatus()
          publishProgress("buffering", force = true)
        }
        MediaPlayer.MEDIA_INFO_BUFFERING_END -> {
          buffering = false
          updatePlaybackStatus()
          publishProgress(currentPlaybackState(), force = true)
        }
      }
      false
    }
    player.setOnErrorListener { _, what, extra ->
      prepared = false
      buffering = false
      hidePlaybackStatus()
      mainHandler.removeCallbacks(progressTicker)
      fail("orion-player-media-error-$what-$extra", "Android could not play this verified MP4.")
      true
    }

    try {
      configureVerifiedDataSource(player, asset)
      renderSurface?.let(player::setSurface)
      player.prepareAsync()
    } catch (_: Throwable) {
      fail("orion-player-data-source-failed", "Orion could not open the verified media descriptor.")
    }
  }

  private fun readOfflineSuccessor(): OfflineSuccessor? {
    val raw = intent.getStringExtra(EXTRA_UP_NEXT) ?: return null
    return try {
      val item = JSONObject(raw)
      val assetId = item.optString("assetId")
      val season = item.optInt("season")
      val episode = item.optInt("episode")
      if (!assetId.matches(Regex("^[A-Za-z0-9._:-]{1,140}$")) || assetId == requestedAssetId ||
        season <= 0 || episode <= 1
      ) return null
      OfflineSuccessor(assetId, item.optString("title").trim().take(160).ifBlank { "Episode $episode" },
        season, episode, item.optString("artwork").take(1024))
    } catch (_: Exception) {
      null
    }
  }

  // Inspect only the existing exact owned assets. The finalized resolver remains the file authority.
  private fun verifyOfflineSuccessor(next: OfflineSuccessor): Boolean = try {
    val assets = OrionDownloadJobStore.ownershipAssets(setOf(requestedAssetId, next.assetId))
    val byId = (0 until assets.length()).mapNotNull { assets.optJSONObject(it) }
      .associateBy { it.optString("assetId") }
    val origin = byId[requestedAssetId]?.optJSONObject("media")
    val targetAsset = byId[next.assetId]
    val target = targetAsset?.optJSONObject("media")
    origin != null && target != null &&
      origin.optString("mediaType") == "tv" && target.optString("mediaType") == "tv" &&
      origin.optString("id").isNotBlank() && target.optString("id") == origin.optString("id") &&
      target.optString("libraryKind") == origin.optString("libraryKind") &&
      origin.optInt("season") == next.season && target.optInt("season") == next.season &&
      origin.optInt("episode") == next.episode - 1 && target.optInt("episode") == next.episode &&
      targetAsset.optString("destination") == "orion-library" && targetAsset.optBoolean("playInOrion") &&
      targetAsset.optString("container") == "mp4" && targetAsset.optString("mimeType") == "video/mp4" &&
      OrionDownloadArtifactManager.resolveFinalizedPlayerAsset(applicationContext, next.assetId).asset?.assetId == next.assetId
  } catch (_: Exception) {
    false
  }

  private fun loadSuccessorArtwork(location: String): android.graphics.Bitmap? = try {
    val parsed = android.net.Uri.parse(location)
    val path = parsed.path
    if (parsed.scheme != "file" || path == null) null else {
      val file = File(path).canonicalFile
      val directory = File(filesDir, "orion-offline-artwork-v1").canonicalFile
      if (file.parentFile != directory || !file.isFile || file.length() !in 1L..2_500_000L) null
      else BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = 2 })
    }
  } catch (_: Exception) {
    null
  }

  private fun buildOfflineUpNext(next: OfflineSuccessor, artwork: android.graphics.Bitmap?) {
    fun foreground(preferred: Int, surface: Int, minimum: Double = 4.5): Int =
      readableTint(preferred, contrastTextColor(surface), surface, surface, minimum)

    val labelColor = foreground(accentColor, panelFillColor)
    val onAccentColor = foreground(parseRgbExtra(EXTRA_THEME_ON_ACCENT, contrastTextColor(accentColor)), accentColor)
    val controlFillColor = parseRgbExtra(EXTRA_THEME_SURFACE, panelFillColor)
    val cancelColor = foreground(contentTextColor, controlFillColor)
    val cancelBorder = foreground(composite(borderColor, controlFillColor), controlFillColor, 3.0)
    val match = ViewGroup.LayoutParams.MATCH_PARENT
    val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
    val actionGap = dp(8)
    val artworkGap = dp(12)
    val touchSize = dp(48)

    val detail = LinearLayout(this).apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL }
    val copy = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    val title = chromeLabel(next.title, 17f).apply {
      setTextColor(foreground(contentTextColor, panelFillColor))
      gravity = Gravity.START
      setSingleLine(false)
    }
    val episode = chromeLabel("Season ${next.season} · Episode ${next.episode}", 12f).apply {
      setTextColor(foreground(secondaryTextColor, panelFillColor))
      setTypeface(typeface, Typeface.NORMAL)
      gravity = Gravity.START
    }
    copy.addView(chromeLabel("UP NEXT", 13f).apply {
      setTextColor(labelColor)
      gravity = Gravity.START
    }, LinearLayout.LayoutParams(match, wrap))
    copy.addView(episode, LinearLayout.LayoutParams(match, wrap).apply { topMargin = dp(4) })
    copy.addView(title, LinearLayout.LayoutParams(match, wrap).apply { topMargin = dp(2) })
    detail.addView(copy, LinearLayout.LayoutParams(match, wrap))
    val thumbnail = artwork?.let { bitmap ->
      ImageView(this).apply {
        setImageBitmap(bitmap)
        scaleType = ImageView.ScaleType.CENTER_CROP
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        detail.addView(this, LinearLayout.LayoutParams(wrap, wrap))
      }
    }
    val detailsScroll = ScrollView(this).apply {
      addView(detail, FrameLayout.LayoutParams(match, wrap))
    }

    val clock = chromeLabel("", 13f).apply {
      setTextColor(labelColor)
      setTypeface(typeface, Typeface.NORMAL)
      gravity = Gravity.START
      accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    val playLabel = "Play Now"
    val play = button(playLabel).apply {
      contentDescription = "Play episode ${next.episode} now"
      setTextColor(onAccentColor)
      background = buttonBackground(accentColor, onAccentColor, 10)
      setPadding(dp(8), dp(8), dp(8), dp(8))
      setOnClickListener { beginOfflineHandoff(naturalEnd = false) }
    }
    val cancel = button("Cancel").apply {
      setTextColor(cancelColor)
      background = buttonBackground(controlFillColor, cancelColor, 10, strokeColor = cancelBorder)
      setPadding(dp(8), dp(8), dp(8), dp(8))
      setOnClickListener { cancelOfflineUpNext() }
    }
    val actions = LinearLayout(this).apply {
      isBaselineAligned = false
      layoutDirection = View.LAYOUT_DIRECTION_LTR
      addView(play, LinearLayout.LayoutParams(0, match, OrionOfflineUpNextLayout.PLAY_WEIGHT.toFloat()))
      addView(cancel, LinearLayout.LayoutParams(0, match, OrionOfflineUpNextLayout.CANCEL_WEIGHT.toFloat()))
    }
    val footer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      addView(clock, LinearLayout.LayoutParams(match, wrap).apply { topMargin = dp(8) })
      addView(actions, LinearLayout.LayoutParams(match, wrap).apply { topMargin = dp(8) })
    }
    val playGlyph = glyph(Glyph.PLAY, 16, onAccentColor).apply {
      setBounds(0, 0, intrinsicWidth, intrinsicHeight)
    }
    val playWithGlyph = android.text.SpannableString("\uFFFC\u00A0$playLabel").apply {
      setSpan(android.text.style.ImageSpan(playGlyph, android.text.style.ImageSpan.ALIGN_CENTER),
        0, 1, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    var showPlayGlyph = false
    val panel = object : LinearLayout(this) {
      override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val panelWidth = min(dp(300), MeasureSpec.getSize(widthMeasureSpec))
        val contentWidth = (panelWidth - paddingLeft - paddingRight).coerceAtLeast(0)
        val geometry = OrionOfflineUpNextLayout.measure(
          contentWidth = contentWidth,
          copyWidth = max(dp(108), kotlin.math.ceil(episode.paint.measureText(episode.text.toString())).toInt()),
          artworkGap = artworkGap,
          minArtworkWidth = dp(64),
          maxArtworkWidth = dp(88),
          touchSize = touchSize,
          actionGap = actionGap,
          hasArtwork = thumbnail != null,
        )
        detail.orientation = if (geometry.artworkBesideCopy) HORIZONTAL else VERTICAL
        (copy.layoutParams as LayoutParams).apply {
          width = if (geometry.artworkBesideCopy) 0 else match
          weight = if (geometry.artworkBesideCopy) 1f else 0f
        }
        thumbnail?.let { image ->
          (image.layoutParams as LayoutParams).apply {
            width = geometry.artworkWidth
            height = width * 54 / 88
            marginStart = if (geometry.artworkBesideCopy) artworkGap else 0
            resolveLayoutDirection(layoutDirection)
            topMargin = if (geometry.artworkBesideCopy) 0 else dp(8)
          }
        }
        actions.orientation = if (geometry.actionsBesideEachOther) HORIZONTAL else VERTICAL
        (play.layoutParams as LayoutParams).apply {
          width = if (geometry.actionsBesideEachOther) 0 else match
          height = if (geometry.actionsBesideEachOther) match else wrap
          weight = if (geometry.actionsBesideEachOther) OrionOfflineUpNextLayout.PLAY_WEIGHT.toFloat() else 0f
        }
        (cancel.layoutParams as LayoutParams).apply {
          width = play.layoutParams.width
          height = play.layoutParams.height
          weight = if (geometry.actionsBesideEachOther) OrionOfflineUpNextLayout.CANCEL_WEIGHT.toFloat() else 0f
          marginStart = if (geometry.actionsBesideEachOther) actionGap else 0
          resolveLayoutDirection(actions.layoutDirection)
          topMargin = if (geometry.actionsBesideEachOther) 0 else actionGap
        }
        val fitsPlayGlyph = geometry.playWidth >= play.paddingLeft + play.paddingRight + playGlyph.intrinsicWidth +
          play.paint.measureText("\u00A0$playLabel")
        if (fitsPlayGlyph != showPlayGlyph) {
          showPlayGlyph = fitsPlayGlyph
          play.text = if (showPlayGlyph) playWithGlyph else playLabel
        }

        val exactContentWidth = MeasureSpec.makeMeasureSpec(contentWidth, MeasureSpec.EXACTLY)
        val naturalHeight = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        footer.measure(exactContentWidth, naturalHeight)
        val availableHeight = MeasureSpec.getSize(heightMeasureSpec) - paddingTop - paddingBottom - footer.measuredHeight
        val bodyHeight = MeasureSpec.makeMeasureSpec(availableHeight.coerceAtLeast(0), MeasureSpec.AT_MOST)
        detailsScroll.measure(exactContentWidth, bodyHeight)
        detailsScroll.layoutParams.height = detailsScroll.measuredHeight
        super.onMeasure(MeasureSpec.makeMeasureSpec(panelWidth, MeasureSpec.EXACTLY), heightMeasureSpec)
      }

      override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        if (offlinePromptUsable()) upNext.markDrawn()
      }
    }.apply {
      orientation = LinearLayout.VERTICAL
      elevation = dp(12).toFloat()
      setPadding(dp(14), dp(12), dp(14), dp(12))
      background = roundedBackground(panelFillColor, borderColor, 14)
      visibility = View.GONE
      isClickable = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) accessibilityPaneTitle = "Up Next"
      addView(detailsScroll, LinearLayout.LayoutParams(match, wrap))
      addView(footer, LinearLayout.LayoutParams(match, wrap))
    }
    upNextClock = clock
    upNextPlay = play
    upNextPanel = panel
    upNextHost = FrameLayout(this).apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      addView(panel, FrameLayout.LayoutParams(wrap, wrap, Gravity.END or Gravity.CENTER_VERTICAL))
      playerRoot.addView(this, FrameLayout.LayoutParams(match, match))
    }
    applyOfflineUpNextInsets()
  }

  private fun applyOfflineUpNextInsets() {
    upNextHost?.setPadding(safeInsetLeft + dp(18), safeInsetTop + dp(12),
      safeInsetRight + dp(18), safeInsetBottom + dp(12))
  }

  private fun offlinePlaybackAvailable(): Boolean =
    successorVerified && hostResumed && hasWindowFocus() && !isFinishing && !released &&
      !controlsLocked && selectorOverlay.visibility != View.VISIBLE

  private fun offlinePositionSettled(): Boolean =
    !seekingByUser && !trackingSeekBar && pendingSeek == null && swipeSeek == null

  private fun offlinePromptUsable(): Boolean {
    val panel = upNextPanel ?: return false
    val visible = Rect()
    return offlinePlaybackAvailable() && offlinePositionSettled() && panel.isShown &&
      panel.getGlobalVisibleRect(visible) && visible.width() >= panel.width && visible.height() >= panel.height &&
      panel.width > 0 && panel.height > 0
  }

  private fun updateOfflineUpNext(position: Long, duration: Long, player: MediaPlayer) {
    val panel = upNextPanel ?: return
    upNext.update(duration - position, duration > 0 && offlinePlaybackAvailable() && offlinePositionSettled(),
      !buffering && !completed && try { player.isPlaying } catch (_: IllegalStateException) { false })
    panel.visibility = if (upNext.remainingSeconds == null) View.GONE else View.VISIBLE
    val label = if (upNext.pending) "Checking downloaded episode…" else upNext.remainingSeconds?.let { "Starting in ${it}s" }
    if (upNextClock?.text?.toString() != label.orEmpty()) upNextClock?.text = label.orEmpty()
  }

  private fun hideOfflineUpNext() {
    upNext.hide()
    upNextPanel?.visibility = View.GONE
    upNextPlay?.isEnabled = true
  }

  private fun cancelOfflineUpNext() {
    upNext.cancel()
    hideOfflineUpNext()
  }

  private fun beginOfflineHandoff(naturalEnd: Boolean): Boolean {
    val next = successor ?: return false
    if (!offlinePromptUsable() || (naturalEnd && buffering)) return false
    val attempt = upNext.claim(naturalEnd) ?: return false
    upNextClock?.text = if (naturalEnd) "Starting in 0s" else "Checking downloaded episode…"
    upNextPlay?.isEnabled = false
    resolver.execute {
      val verified = verifyOfflineSuccessor(next)
      runOnUiThread {
        val usable = offlinePromptUsable()
        if (upNext.finish(attempt, verified && usable)) {
          finishWithPlaybackResult(naturalCompletion = naturalEnd, successorAssetId = next.assetId)
        } else if (!verified && usable && upNext.remainingSeconds == null) {
          hideOfflineUpNext()
          Toast.makeText(this, "The next downloaded episode is no longer available.", Toast.LENGTH_SHORT).show()
        }
      }
    }
    return true
  }

  private fun configureVerifiedDataSource(player: MediaPlayer, asset: OrionOfflinePlayerAsset) {
    val document = asset.mediaDocument
    val file = asset.mediaFile
    when {
      document != null -> {
        val afd = contentResolver.openAssetFileDescriptor(document.uri, "r")
          ?: throw IllegalStateException("Verified media document could not be opened.")
        afd.use {
          val length = if (it.length > 0L) it.length else document.sizeBytes
          if (length <= 0L || length != document.sizeBytes) {
            throw IllegalStateException("Verified media length changed before playback.")
          }
          player.setDataSource(it.fileDescriptor, it.startOffset.coerceAtLeast(0L), length)
        }
      }
      file != null -> {
        if (!file.isFile || file.length() <= 0L) throw IllegalStateException("Verified media file is missing.")
        FileInputStream(file).use {
          player.setDataSource(it.fd, 0L, file.length())
        }
      }
      else -> throw IllegalStateException("Finalized media descriptor is missing.")
    }
  }

  private fun buildUi() {
    audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    accessibilityManager = getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      isClickable = true
      setOnClickListener {
        if (controlsLocked) {
          showUnlockAffordance()
          return@setOnClickListener
        }
        if (::chrome.isInitialized && chrome.visibility == View.VISIBLE && chrome.alpha > 0.5f) {
          hideChrome()
        } else {
          showChrome()
          restoreControlFocus(playPauseView) { chromeControlsVisible && !controlsLocked && selectorOverlay.visibility != View.VISIBLE }
        }
      }
    }
    playerRoot = root
    var multiplePointers = false
    val tapGestureDetector = GestureDetector(
      this,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(event: MotionEvent): Boolean {
          verticalGestureMode = null
          gestureStartBrightness = currentWindowBrightness()
          gestureStartVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
          return true
        }

        override fun onSingleTapConfirmed(event: MotionEvent): Boolean {
          root.performClick()
          return true
        }

        override fun onScroll(
          downEvent: MotionEvent?,
          event: MotionEvent,
          distanceX: Float,
          distanceY: Float,
        ): Boolean {
          if (controlsLocked) {
            showUnlockAffordance()
            return true
          }
          if (multiplePointers) return true
          val start = downEvent ?: return false
          val totalX = event.x - start.x
          val totalY = event.y - start.y
          if (verticalGestureMode == null) {
            val horizontalDrag = abs(totalX) >= dp(SWIPE_SEEK_START_DP).toFloat() &&
              abs(totalX) > abs(totalY) * 1.15f
            if (swipeSeek != null || (horizontalDrag && beginSwipeSeek())) {
              updateSwipeSeek(totalX)
              return true
            }
            if (abs(totalY) < dp(VERTICAL_GESTURE_START_DP).toFloat()) return false
            if (abs(totalY) <= abs(totalX) * 1.15f) return false
            verticalGestureMode = if (start.x < root.width / 2f) "brightness" else "volume"
          }
          val verticalFraction = ((start.y - event.y) / max(1, root.height).toFloat()) * 1.15f
          when (verticalGestureMode) {
            "brightness" -> applyBrightnessGesture(verticalFraction)
            "volume" -> applyVolumeGesture(verticalFraction)
          }
          return true
        }

        override fun onDoubleTap(event: MotionEvent): Boolean {
          if (controlsLocked) {
            showUnlockAffordance()
            return true
          }
          val player = mediaPlayer ?: return true
          if (!prepared) return true
          val offsetMs = if (event.x < root.width / 2f) -DOUBLE_TAP_SEEK_MS else DOUBLE_TAP_SEEK_MS
          seekByOffset(player, offsetMs)
          return true
        }
      },
    )
    root.setOnTouchListener { _, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> multiplePointers = false
        MotionEvent.ACTION_POINTER_DOWN -> {
          multiplePointers = true
          finishSwipeSeek(commit = false)
        }
      }
      val handled = tapGestureDetector.onTouchEvent(event)
      if (swipeSeek != null &&
        (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL)
      ) {
        finishSwipeSeek(commit = event.actionMasked == MotionEvent.ACTION_UP)
        true
      } else handled
    }

    textureView = TextureView(this).apply {
      surfaceTextureListener = this@OrionPlayerActivity
      isOpaque = true
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    root.addView(textureView, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
      Gravity.CENTER,
    ))

    // Keep the decoded TextureView pristine. The cinematic chrome uses only
    // translucent gradient scrims so Android 9 and newer devices share one
    // safe presentation path without frame capture or video-surface effects.
    val top = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), dp(10), dp(16), dp(18))
      background = cinematicChromeScrim(top = true)
    }
    playerHeader = top
    val back = button("").apply {
      setPadding(0, 0, 0, 0)
      setChromeButtonSurface(this, alphaColor(chromeFillColor, 224), 22)
      foreground = glyph(Glyph.BACK, 23)
      contentDescription = "Back"
      setOnClickListener { finishWithPlaybackResult() }
    }
    titleView = TextView(this).apply {
      setTextColor(chromeTextColor)
      textSize = 15.5f
      setTypeface(typeface, Typeface.BOLD)
      setPadding(dp(10), 0, dp(10), 0)
      setShadowLayer(4f, 0f, 1f, alphaColor(Color.BLACK, 220))
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    val offlineBadge = chromeLabel("Offline", 12f).apply {
      setPadding(dp(7), dp(3), dp(7), dp(3))
      background = filledShape(alphaColor(chromeFillColor, 212), 8)
      if (resources.configuration.fontScale <= 1.3f) addLabelGlyph(this, Glyph.DOWNLOAD, 14)
      contentDescription = "Orion offline playback"
    }
    top.addView(back, LinearLayout.LayoutParams(dp(44), dp(44)))
    top.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    top.addView(offlineBadge, LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
    ))

    val bottom = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(18), dp(4), dp(18), dp(12))
      background = cinematicChromeScrim(top = false)
    }
    dock = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(8), 0, dp(8), dp(4))
    }
    bottom.addView(dock)
    seekPreviewView = chromeLabel("", 12f).apply {
      setPadding(dp(10), dp(5), dp(10), dp(5))
      background = filledShape(alphaColor(chromeFillColor, 240), 8)
      visibility = View.GONE
      elevation = dp(3).toFloat()
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    seekBar = SeekBar(this).apply {
      max = TIMELINE_PROGRESS_MAX
      progressDrawable = timelineDrawable()
      thumb = roundedBackground(chromeTextColor, alphaColor(chromeFillColor, 255), 7).apply { setSize(dp(14), dp(14)) }
      thumbOffset = dp(7)
      background = buttonBackground(Color.TRANSPARENT, chromeTextColor, 8)
      setPadding(dp(8), paddingTop, dp(8), paddingBottom)
      contentDescription = "Playback position"
      isEnabled = false
      setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
        override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
          if (!fromUser) return
          val duration = safeDuration(mediaPlayer)
          val target = OrionMediaPlayerSeekPolicy.targetMs(duration, progress, TIMELINE_PROGRESS_MAX)
          updateTimeLabels(target, duration)
          if (!trackingSeekBar) {
            val player = mediaPlayer ?: return
            if (duration > 0L) commitTimelineSeek(player, duration, progress)
            return
          }
          showSeekPreview(target)
        }
        override fun onStartTrackingTouch(seekBar: SeekBar?) {
          finishSwipeSeek(commit = false)
          trackingSeekBar = true
          seekingByUser = true
          val duration = safeDuration(mediaPlayer)
          val progress = seekBar?.progress ?: 0
          showSeekPreview(OrionMediaPlayerSeekPolicy.targetMs(duration, progress, TIMELINE_PROGRESS_MAX))
          showChrome(autoHide = false)
          publishProgress("seeking", force = true)
        }
        override fun onStopTrackingTouch(seekBar: SeekBar?) {
          trackingSeekBar = false
          hideSeekPreview()
          val player = mediaPlayer ?: return
          val duration = safeDuration(player)
          commitTimelineSeek(player, duration, seekBar?.progress ?: 0)
        }
      })
    }
    positionView = timeLabel()
    durationView = timeLabel()
    dock.addView(LinearLayout(this).apply {
      gravity = Gravity.CENTER_VERTICAL
      addView(positionView)
      addView(seekBar, LinearLayout.LayoutParams(0, dp(48), 1f))
      addView(durationView)
    })

    val controls = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(0, dp(2), 0, dp(4))
    }
    transport = controls
    rewindView = button("").apply {
      foreground = glyph(Glyph.REWIND, 30)
      setChromeButtonSurface(this, alphaColor(chromeFillColor, 214), 24)
      contentDescription = "Rewind 10 seconds"
      setOnClickListener {
        val player = mediaPlayer ?: return@setOnClickListener
        if (!prepared) return@setOnClickListener
        seekByOffset(player, -TRANSPORT_SEEK_MS)
      }
    }
    playPauseView = button("").apply {
      val tint = contrastTextColor(accentColor)
      foreground = glyph(Glyph.PLAY, 27, tint)
      contentDescription = "Play"
      background = buttonBackground(accentColor, tint, 28)
      setOnClickListener {
        val player = mediaPlayer ?: return@setOnClickListener
        if (!prepared) return@setOnClickListener
        if (togglePlaybackDuringPendingSeek(player)) return@setOnClickListener
        try {
          if (player.isPlaying) {
            player.pause()
            showPlayAction("Play")
            publishProgress("paused", force = true)
            showChrome(autoHide = false)
          } else {
            if (completed) {
              completed = false
              requestSeek(player, 0L, playWhenSettled = true)
              return@setOnClickListener
            }
            player.start()
            showPlayAction("Pause")
            publishProgress("playing", force = true)
            showChrome()
          }
        } catch (_: Throwable) { Unit }
      }
    }
    forwardView = button("").apply {
      foreground = glyph(Glyph.FORWARD, 30)
      setChromeButtonSurface(this, alphaColor(chromeFillColor, 214), 24)
      contentDescription = "Forward 10 seconds"
      setOnClickListener {
        val player = mediaPlayer ?: return@setOnClickListener
        if (!prepared) return@setOnClickListener
        seekByOffset(player, TRANSPORT_SEEK_MS)
      }
    }
    speedView = dockButton().apply {
      contentDescription = "Playback speed: 1 times"
      isEnabled = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
      alpha = if (isEnabled) 1f else 0.45f
      setOnClickListener {
        if (!prepared || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@setOnClickListener
        openPanel(PlayerPanel.SPEED, this)
      }
    }
    audioView = dockButton().apply {
      contentDescription = "Audio track unavailable"
      isEnabled = false
      alpha = 0.45f
      setOnClickListener {
        if (!prepared || audioTracks.size <= 1) return@setOnClickListener
        openPanel(PlayerPanel.AUDIO, this)
      }
    }
    presentationView = dockButton().apply {
      setOnClickListener { openPanel(PlayerPanel.FIT, this) }
    }
    subtitleButton = dockButton().apply {
      contentDescription = "Subtitles off"
      setOnClickListener {
        if (subtitleTracks.isEmpty()) return@setOnClickListener
        openPanel(PlayerPanel.SUBTITLES, this)
      }
    }
    lockView = dockButton().apply {
      contentDescription = "Lock player controls"
      setOnClickListener { setControlsLocked(true) }
    }
    settingsView = dockButton().apply {
      contentDescription = "Player settings"
      setOnClickListener { openPanel(PlayerPanel.SETTINGS, this) }
    }
    controls.addView(rewindView, LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(10) })
    controls.addView(playPauseView, LinearLayout.LayoutParams(dp(56), dp(56)).apply { marginEnd = dp(10) })
    controls.addView(forwardView, LinearLayout.LayoutParams(dp(48), dp(48)))
    dockActions = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(2), 0, dp(2))
      background = dockActionScrim()
      for (action in listOf(speedView, audioView, subtitleButton, presentationView, lockView, settingsView)) {
        val slot = FrameLayout(this@OrionPlayerActivity)
        slot.addView(action, FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT,
          ViewGroup.LayoutParams.WRAP_CONTENT,
          Gravity.CENTER,
        ))
        addView(slot, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      }
    }
    dock.addView(dockActions)
    dockActions.addOnLayoutChangeListener { _, left, _, right, _, oldLeft, _, oldRight, _ ->
      if (right - left != oldRight - oldLeft) updateDockActions()
    }
    dock.addOnLayoutChangeListener { _, _, topEdge, _, bottomEdge, _, oldTop, _, oldBottom ->
      if (topEdge != oldTop || bottomEdge != oldBottom) updateSubtitleGeometry()
    }
    updateDockActions()

    subtitleView = TextView(this).apply {
      gravity = Gravity.CENTER
      setPadding(dp(12), dp(6), dp(12), dp(6))
      visibility = View.GONE
      maxLines = 4
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    root.addView(subtitleView, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL,
    ).apply {
      bottomMargin = dp(subtitleBottomMarginDp())
      leftMargin = dp(24)
      rightMargin = dp(24)
    })
    applySubtitleAppearance()

    chrome = FrameLayout(this).apply {
      addView(top, FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP,
      ))
      addView(bottom, FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM,
      ))
      addView(controls, FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      ))
    }
    root.addView(chrome, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
    ))

    root.addView(seekPreviewView, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL,
    ))

    playbackStatusSpinner = ProgressBar(this).apply {
      isIndeterminate = true
      indeterminateTintList = ColorStateList.valueOf(chromeAccentColor)
    }
    playbackStatusText = TextView(this).apply {
      setTextColor(chromeTextColor)
      textSize = 12.5f
      setTypeface(typeface, Typeface.BOLD)
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(8), 0, 0, 0)
    }
    playbackStatusOverlay = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(dp(12), dp(8), dp(14), dp(8))
      background = filledShape(alphaColor(chromeFillColor, 228), 12)
      visibility = View.GONE
      elevation = dp(4).toFloat()
      accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
      addView(playbackStatusSpinner, LinearLayout.LayoutParams(dp(22), dp(22)))
      addView(playbackStatusText, LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ))
    }
    root.addView(playbackStatusOverlay, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.TOP or Gravity.CENTER_HORIZONTAL,
    ))

    brightnessHint = gestureHint("Brightness", Glyph.SUN)
    volumeHint = gestureHint("Volume", Glyph.SPEAKER)
    root.addView(brightnessHint, edgeOverlayParams(left = true))
    root.addView(volumeHint, edgeOverlayParams(left = false))
    gestureFeedbackValue = chromeLabel("", 12f)
    gestureFeedbackFill = View(this).apply { background = filledShape(chromeAccentColor, 2) }
    gestureFeedbackTrack = FrameLayout(this).apply {
      background = filledShape(timelineTrackColor, 2)
      addView(gestureFeedbackFill, FrameLayout.LayoutParams(dp(4), 0, Gravity.BOTTOM))
    }
    gestureFeedbackView = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(8), dp(7), dp(8), dp(7))
      background = filledShape(alphaColor(chromeFillColor, 228), 12)
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      visibility = View.GONE
      alpha = 0f
      addView(gestureFeedbackTrack, LinearLayout.LayoutParams(dp(4), dp(GESTURE_METER_HEIGHT_DP)))
      addView(gestureFeedbackValue, LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(4) })
    }
    root.addView(gestureFeedbackView, edgeOverlayParams(left = true))

    selectorOverlay = FrameLayout(this).apply {
      visibility = View.GONE
      isClickable = true
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      setOnClickListener { dismissChoicePanel() }
    }
    root.addView(selectorOverlay, FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT,
    ))

    unlockView = button("Unlock").apply {
      visibility = View.GONE
      alpha = 0f
      addLabelGlyph(this, Glyph.UNLOCK, 17)
      setChromeButtonSurface(this, alphaColor(chromeFillColor, 224), 12)
      contentDescription = "Unlock player controls"
      setOnClickListener { setControlsLocked(false) }
    }
    root.addView(unlockView, unlockParams())

    root.addOnLayoutChangeListener { _, left, topEdge, right, bottomEdge, oldLeft, oldTop, oldRight, oldBottom ->
      if (right - left != oldRight - oldLeft || bottomEdge - topEdge != oldBottom - oldTop) {
        positionSelector()
        updateSubtitleGeometry()
        if (seekPreviewView.visibility == View.VISIBLE) positionSeekPreview()
        if (chromeControlsVisible) showGestureHints()
      }
    }
    subtitleView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionTransportAndStatus() }
    controls.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionTransportAndStatus() }
    playbackStatusOverlay.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> positionTransportAndStatus() }
    seekPreviewView.addOnLayoutChangeListener { _, left, topEdge, right, bottomEdge, oldLeft, oldTop, oldRight, oldBottom ->
      if (right - left != oldRight - oldLeft || bottomEdge - topEdge != oldBottom - oldTop) positionSeekPreview()
    }
    seekBar.addOnLayoutChangeListener { _, left, _, right, _, oldLeft, _, oldRight, _ ->
      if ((left != oldLeft || right != oldRight) && seekPreviewView.visibility == View.VISIBLE) positionSeekPreview()
    }

    root.setOnApplyWindowInsetsListener { _, insets ->
      val resolvedInsets = resolveSafeInsets(insets)
      safeInsetLeft = resolvedInsets.left
      safeInsetTop = resolvedInsets.top
      safeInsetRight = resolvedInsets.right
      safeInsetBottom = resolvedInsets.bottom

      top.setPadding(
        dp(16) + safeInsetLeft,
        dp(10) + safeInsetTop,
        dp(16) + safeInsetRight,
        dp(18),
      )
      bottom.setPadding(
        dp(18) + safeInsetLeft,
        dp(4),
        dp(18) + safeInsetRight,
        dp(12) + safeInsetBottom,
      )
      brightnessHint.layoutParams = edgeOverlayParams(left = true)
      volumeHint.layoutParams = edgeOverlayParams(left = false)
      gestureFeedbackView.layoutParams = edgeOverlayParams(left = gestureFeedbackLeft != false)
      unlockView.layoutParams = unlockParams()
      positionSelector()
      applyOfflineUpNextInsets()
      updateSubtitleGeometry()
      if (seekPreviewView.visibility == View.VISIBLE) positionSeekPreview()
      insets
    }

    updateChromeAccessibility()
    setContentView(root)
    root.requestApplyInsets()
  }

  private fun updateProgress() {
    if (!prepared) return
    val player = mediaPlayer ?: return
    val actualPosition = safePosition(player)
    val position = OrionMediaPlayerSeekPolicy.displayPosition(actualPosition, pendingSeek?.targetMs)
    val duration = safeDuration(player)
    seekBar.isEnabled = duration > 0L
    if (!trackingSeekBar && swipeSeek == null && duration > 0L) {
      seekBar.progress = timelineProgress(position, duration)
      updateTimeLabels(position, duration)
    }
    updatePlayPausePresentation(player)
    // Subtitle timing remains tied to the decoder's confirmed position. Only
    // the seek/progress presentation is pinned to the requested target while
    // an OEM MediaPlayer is still settling an asynchronous seek.
    updateSubtitle(actualPosition)
    updateOfflineUpNext(actualPosition, duration, player)
    updatePlaybackStatus()
    publishProgress(currentPlaybackState())
  }

  private fun timelineProgress(position: Long, duration: Long): Int =
    ((position.toDouble() / duration) * TIMELINE_PROGRESS_MAX).roundToInt().coerceIn(0, TIMELINE_PROGRESS_MAX)

  private fun beginSwipeSeek(): Boolean {
    if (!hostResumed || isFinishing || !hasWindowFocus() || controlsLocked || trackingSeekBar ||
      panelStack.isNotEmpty() || accessibilityManager.isTouchExplorationEnabled
    ) return false
    val player = mediaPlayer ?: return false
    val duration = safeDuration(player)
    val width = playerRoot.width - safeInsetLeft - safeInsetRight
    if (duration <= 0L || width <= 0) return false
    val start = pendingSeek?.targetMs ?: safePosition(player)
    swipeSeek = SwipeSeek(start, duration, width, start)
    hideGestureHints()
    hideGestureFeedback(immediate = true)
    showChrome(autoHide = false)
    return true
  }

  private fun updateSwipeSeek(deltaX: Float) {
    val swipe = swipeSeek ?: return
    val fraction = deltaX.toDouble() / swipe.width
    val offset = (fraction * min(swipe.durationMs, SWIPE_SEEK_SPAN_MS)).roundToLong()
    swipe.targetMs = (swipe.startMs + offset).coerceIn(0L, swipe.durationMs - 1L)
    seekBar.progress = timelineProgress(swipe.targetMs, swipe.durationMs)
    updateTimeLabels(swipe.targetMs, swipe.durationMs)
    showSeekPreview(swipe.targetMs)
  }

  private fun finishSwipeSeek(commit: Boolean) {
    val swipe = swipeSeek ?: return
    swipeSeek = null
    hideSeekPreview()
    val player = mediaPlayer
    if (commit && hostResumed && !isFinishing && hasWindowFocus() && !controlsLocked && !trackingSeekBar &&
      panelStack.isEmpty() && !accessibilityManager.isTouchExplorationEnabled && player != null && prepared
    ) {
      commitUserSeek(player, swipe.targetMs)
    } else if (hostResumed) {
      updateProgress()
      if (hasWindowFocus() && !controlsLocked && panelStack.isEmpty()) showChrome()
    }
  }

  private fun commitTimelineSeek(player: MediaPlayer, duration: Long, progress: Int) {
    if (duration <= 0L || controlsLocked) return
    commitUserSeek(player, OrionMediaPlayerSeekPolicy.targetMs(duration, progress, TIMELINE_PROGRESS_MAX))
  }

  private fun commitUserSeek(player: MediaPlayer, target: Long) {
    val playWhenSettled = pendingSeek?.playWhenSettled
      ?: try { player.isPlaying } catch (_: Throwable) { false }
    requestSeek(player, target, playWhenSettled = playWhenSettled)
  }

  private fun updateTimeLabels(position: Long, duration: Long) {
    val elapsed = formatTime(position)
    val total = formatTime(duration)
    if (durationView.text != total) {
      durationView.text = total
      // Reserve the elapsed label's width for this title before a seek moves the thumb.
      positionView.setWidth(kotlin.math.ceil(positionView.paint.measureText(total)).toInt())
    }
    if (positionView.text != elapsed) positionView.text = elapsed
  }

  private fun showSeekPreview(targetMs: Long) {
    if (!::seekPreviewView.isInitialized || !::seekBar.isInitialized) return
    val revealing = seekPreviewView.visibility != View.VISIBLE
    seekPreviewView.text = formatTime(targetMs)
    if (revealing) {
      val safeWidth = max(1, playerRoot.width - safeInsetLeft - safeInsetRight)
      seekPreviewView.measure(
        View.MeasureSpec.makeMeasureSpec(safeWidth, View.MeasureSpec.AT_MOST),
        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
      )
      seekPreviewView.visibility = View.VISIBLE
      updateSubtitleGeometry()
    }
    positionSeekPreview()
  }

  private fun positionSeekPreview() {
    val generation = ++previewGeneration
    seekPreviewView.post {
      if (generation != previewGeneration || seekPreviewView.visibility != View.VISIBLE) return@post
      val seekBounds = boundsInRoot(seekBar)
      val thumb = seekBar.thumb ?: return@post
      val thumbCenter = seekBounds.left + seekBar.paddingLeft - seekBar.thumbOffset + thumb.bounds.exactCenterX()
      val minX = (safeInsetLeft + dp(8)).toFloat()
      val maxX = max(minX, playerRoot.width - safeInsetRight - dp(8) - seekPreviewView.width.toFloat())
      seekPreviewView.x = (thumbCenter - seekPreviewView.width / 2f).coerceIn(minX, maxX)
      seekPreviewView.y = (boundsInRoot(dock).top - seekPreviewView.height - dp(6)).toFloat()
      updateSubtitleGeometry()
    }
  }

  private fun hideSeekPreview() {
    if (!::seekPreviewView.isInitialized || seekPreviewView.visibility == View.GONE) return
    previewGeneration++
    seekPreviewView.visibility = View.GONE
    updateSubtitleGeometry()
  }

  private fun updatePlaybackStatus() {
    if (!::playbackStatusOverlay.isInitialized) return
    val request = pendingSeek
    val seekingLongEnough = request != null &&
      OrionMediaPlayerSeekPolicy.remainingMs(request, SystemClock.elapsedRealtime()) <=
        OrionMediaPlayerSeekPolicy.SEEK_TIMEOUT_MS - SEEKING_STATUS_DELAY_MS
    val label = when {
      buffering -> "Buffering…"
      seekingLongEnough -> "Seeking…"
      else -> null
    }
    if (label == null || selectorOverlay.visibility == View.VISIBLE) {
      hidePlaybackStatus()
      return
    }
    if (playbackStatusText.text != label) playbackStatusText.text = label
    playbackStatusSpinner.visibility = if (reducedMotion) View.GONE else View.VISIBLE
    playbackStatusText.setPadding(if (reducedMotion) 0 else dp(8), 0, 0, 0)
    playbackStatusOverlay.visibility = View.VISIBLE
    positionTransportAndStatus()
  }

  private fun hidePlaybackStatus() {
    if (::playbackStatusOverlay.isInitialized) playbackStatusOverlay.visibility = View.GONE
  }

  private fun currentWindowBrightness(): Float {
    val windowValue = window.attributes.screenBrightness
    if (windowValue >= 0f) return windowValue.coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
    val systemValue = try {
      Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
    } catch (_: Throwable) {
      128
    }
    return (systemValue / 255f).coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
  }

  private fun applyBrightnessGesture(verticalFraction: Float) {
    val brightness = (gestureStartBrightness + verticalFraction)
      .coerceIn(MIN_WINDOW_BRIGHTNESS, 1f)
    val attributes = window.attributes
    attributes.screenBrightness = brightness
    window.attributes = attributes
    showGestureFeedback(left = true, percent = (brightness * 100f).toInt())
  }

  private fun applyVolumeGesture(verticalFraction: Float) {
    val maxVolume = max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC))
    val delta = (verticalFraction * maxVolume).toInt()
    val target = (gestureStartVolume + delta).coerceIn(0, maxVolume)
    if (target != audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)) {
      audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
    }
    val percent = ((target.toFloat() / maxVolume.toFloat()) * 100f).toInt()
    showGestureFeedback(left = false, percent = percent)
  }

  private fun showGestureFeedback(left: Boolean, percent: Int) {
    if (!hostResumed || controlsLocked || selectorOverlay.visibility == View.VISIBLE) return
    hideGestureHints()
    mainHandler.removeCallbacks(hideGestureFeedbackRunnable)
    val level = percent.coerceIn(0, 100)
    if (gestureFeedbackLeft != left) {
      gestureFeedbackLeft = left
      gestureFeedbackView.layoutParams = edgeOverlayParams(left)
    }
    val label = if (!left && level == 0) "Muted · 0%" else "$level%"
    if (gestureFeedbackValue.text != label || gestureFeedbackValue.tag != left) {
      gestureFeedbackValue.text = label
      gestureFeedbackValue.tag = left
      addLabelGlyph(gestureFeedbackValue, if (left) Glyph.SUN else Glyph.SPEAKER, 16)
    }
    val height = dp(GESTURE_METER_HEIGHT_DP) * level / 100
    if (gestureFeedbackFill.layoutParams.height != height) {
      gestureFeedbackFill.layoutParams = FrameLayout.LayoutParams(dp(4), height, Gravity.BOTTOM)
    }
    if (!gestureFeedbackShowing) {
      gestureFeedbackShowing = true
      gestureFeedbackView.animate().cancel()
      gestureFeedbackView.visibility = View.VISIBLE
      if (reducedMotion) {
        gestureFeedbackView.alpha = 1f
      } else {
        gestureFeedbackView.animate().alpha(1f).setDuration(CHROME_FADE_MS).start()
      }
    }
    mainHandler.postDelayed(hideGestureFeedbackRunnable, GESTURE_FEEDBACK_HIDE_MS)
  }

  private fun hideGestureFeedback(immediate: Boolean = false) {
    mainHandler.removeCallbacks(hideGestureFeedbackRunnable)
    if (!::gestureFeedbackView.isInitialized) return
    gestureFeedbackShowing = false
    gestureFeedbackView.animate().cancel()
    if (immediate || reducedMotion) {
      gestureFeedbackView.alpha = 0f
      gestureFeedbackView.visibility = View.GONE
      return
    }
    gestureFeedbackView.animate()
      .alpha(0f)
      .setDuration(CHROME_FADE_MS)
      .withEndAction {
        if (!gestureFeedbackShowing && gestureFeedbackView.alpha <= 0.01f) {
          gestureFeedbackView.visibility = View.GONE
        }
      }
      .start()
  }

  private fun updatePlayPausePresentation(player: MediaPlayer) {
    val pendingPlayIntent = pendingSeek?.playWhenSettled
    showPlayAction(when {
      pendingPlayIntent != null -> if (pendingPlayIntent) "Pause" else "Play"
      try { player.isPlaying } catch (_: Throwable) { false } -> "Pause"
      completed -> "Replay"
      else -> "Play"
    })
  }

  private fun showPlayAction(action: String) {
    if (action == playAction) return
    playAction = action
    playPauseView.contentDescription = action
    val icon = when (action) {
      "Pause" -> Glyph.PAUSE
      "Replay" -> Glyph.REPLAY
      else -> Glyph.PLAY
    }
    playPauseView.foreground = glyph(icon, 27, contrastTextColor(accentColor))
  }

  private fun togglePlaybackDuringPendingSeek(player: MediaPlayer): Boolean {
    val request = pendingSeek ?: return false
    val playWhenSettled = !request.playWhenSettled
    pendingSeek = OrionMediaPlayerSeekPolicy.withPlayIntent(request, playWhenSettled)
    resumeAfterPause = false
    if (!playWhenSettled) {
      try { if (player.isPlaying) player.pause() } catch (_: Throwable) { Unit }
    }
    updatePlayPausePresentation(player)
    publishProgress("seeking", force = true)
    showChrome(autoHide = false)
    return true
  }

  private fun seekByOffset(player: MediaPlayer, offsetMs: Long) {
    if (!prepared || player !== mediaPlayer) return
    val duration = safeDuration(player)
    if (duration <= 0L) return
    val basePosition = pendingSeek?.targetMs ?: safePosition(player)
    val target = (basePosition + offsetMs).coerceIn(0L, max(0L, duration - 1L))
    val playWhenSettled = pendingSeek?.playWhenSettled
      ?: try { player.isPlaying } catch (_: Throwable) { false }
    showChrome(autoHide = false)
    requestSeek(player, target, playWhenSettled = playWhenSettled)
  }

  private fun requestSeek(player: MediaPlayer, targetMs: Long, playWhenSettled: Boolean) {
    if (!prepared || player !== mediaPlayer) return
    val duration = safeDuration(player)
    val boundedTarget = targetMs.coerceIn(0L, max(0L, duration - 1L))
    val now = SystemClock.elapsedRealtime()
    seekGeneration += 1L
    pendingSeek = OrionMediaPlayerSeekPolicy.Request(
      generation = seekGeneration,
      playerGeneration = playerGeneration,
      targetMs = boundedTarget,
      playWhenSettled = playWhenSettled,
      deadlineUptimeMs = OrionMediaPlayerSeekPolicy.deadline(now),
    )
    seekingByUser = true
    completed = false
    resumeAfterPause = false
    cancelSeekObservation()
    mainHandler.removeCallbacks(seekTimeoutRunnable)
    mainHandler.postDelayed(seekTimeoutRunnable, OrionMediaPlayerSeekPolicy.SEEK_TIMEOUT_MS)
    try { if (player.isPlaying) player.pause() } catch (_: Throwable) { Unit }
    logSeekTransition("request", now, boundedTarget - safePosition(player))
    updateProgress()
    issuePendingSeek(player)
  }

  private fun issuePendingSeek(player: MediaPlayer) {
    val request = pendingSeek ?: return
    if (issuedSeek != null) return
    if (OrionMediaPlayerSeekPolicy.remainingMs(request, SystemClock.elapsedRealtime()) == 0L) {
      finishPendingSeek(timedOut = true)
      return
    }
    cancelSeekObservation()
    val now = SystemClock.elapsedRealtime()
    val issued = OrionMediaPlayerSeekPolicy.issued(request, now, surfaceFrameGeneration)
    issuedSeek = issued
    try {
      when (OrionMediaPlayerSeekPolicy.mode(Build.VERSION.SDK_INT, request.attempt)) {
        OrionMediaPlayerSeekPolicy.Mode.CLOSEST_SYNC ->
          player.seekTo(request.targetMs, MediaPlayer.SEEK_CLOSEST_SYNC)
        OrionMediaPlayerSeekPolicy.Mode.CLOSEST ->
          player.seekTo(request.targetMs, MediaPlayer.SEEK_CLOSEST)
        OrionMediaPlayerSeekPolicy.Mode.LEGACY_PREVIOUS_SYNC ->
          player.seekTo(request.targetMs.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
      }
      logSeekTransition("issued-${request.attempt.name.lowercase()}", now, request.targetMs - safePosition(player))
      publishProgress("seeking", force = true)
    } catch (_: Throwable) {
      if (issuedSeek == issued) issuedSeek = null
      logSeekTransition("issue-failed", now, request.targetMs - safePosition(player))
      finishPendingSeek(timedOut = true)
    }
  }

  private fun handleSeekComplete(player: MediaPlayer) {
    val issued = issuedSeek ?: return
    if (player !== mediaPlayer || !OrionMediaPlayerSeekPolicy.acceptsCallback(issued, playerGeneration)) {
      logSeekTransition("stale-callback", SystemClock.elapsedRealtime(), 0L)
      return
    }
    issuedSeek = null
    val request = pendingSeek ?: return
    if (!OrionMediaPlayerSeekPolicy.matchesAttempt(request, issued)) {
      logSeekTransition("superseded-callback", SystemClock.elapsedRealtime(), request.targetMs - safePosition(player))
      issuePendingSeek(player)
      return
    }
    seekObservation = OrionMediaPlayerSeekPolicy.beginObservation(
      issued,
      SystemClock.elapsedRealtime(),
      surfaceFrameGeneration,
    )
    logSeekTransition("callback-${request.attempt.name.lowercase()}", SystemClock.elapsedRealtime(), request.targetMs - safePosition(player))
    scheduleSeekObservation(player, request)
  }

  private fun scheduleSeekObservation(
    player: MediaPlayer,
    request: OrionMediaPlayerSeekPolicy.Request,
  ) {
    seekObservationRunnable?.let(mainHandler::removeCallbacks)
    val expectedSeekGeneration = request.generation
    val expectedPlayerGeneration = request.playerGeneration
    val expectedAttempt = request.attempt
    val observationPoll = Runnable {
      seekObservationRunnable = null
      val active = pendingSeek ?: return@Runnable
      if (
        active.generation != expectedSeekGeneration ||
        active.playerGeneration != expectedPlayerGeneration ||
        active.attempt != expectedAttempt ||
        player !== mediaPlayer ||
        playerGeneration != expectedPlayerGeneration
      ) {
        return@Runnable
      }
      val observation = seekObservation ?: return@Runnable
      val now = SystemClock.elapsedRealtime()
      val actual = safePosition(player)
      val result = OrionMediaPlayerSeekPolicy.observe(
        active,
        observation,
        actual,
        safeDuration(player),
        now,
        surfaceFrameGeneration,
      )
      seekObservation = result.observation
      when (result.decision) {
        OrionMediaPlayerSeekPolicy.Decision.SETTLE -> {
          logSeekTransition("settled-${active.attempt.name.lowercase()}", now, active.targetMs - actual)
          finishPendingSeek(timedOut = false)
        }
        OrionMediaPlayerSeekPolicy.Decision.FALLBACK -> {
          logSeekTransition("fallback", now, active.targetMs - actual)
          cancelSeekObservation()
          pendingSeek = OrionMediaPlayerSeekPolicy.withFallback(active)
          issuePendingSeek(player)
        }
        OrionMediaPlayerSeekPolicy.Decision.WAIT -> scheduleSeekObservation(player, active)
        OrionMediaPlayerSeekPolicy.Decision.TIMED_OUT -> finishPendingSeek(timedOut = true)
      }
    }
    seekObservationRunnable = observationPoll
    mainHandler.postDelayed(observationPoll, OrionMediaPlayerSeekPolicy.OBSERVATION_INTERVAL_MS)
  }

  private fun cancelSeekObservation() {
    seekObservationRunnable?.let(mainHandler::removeCallbacks)
    seekObservationRunnable = null
    seekObservation = null
  }

  private fun finishPendingSeekFromTimeout() {
    if (pendingSeek == null) return
    finishPendingSeek(timedOut = true)
  }

  private fun finishPendingSeek(timedOut: Boolean) {
    val request = pendingSeek ?: return
    val player = mediaPlayer
    if (timedOut) logSeekTransition("timeout", SystemClock.elapsedRealtime(), request.targetMs - safePosition(player))
    cancelSeekObservation()
    mainHandler.removeCallbacks(seekTimeoutRunnable)
    pendingSeek = null
    seekingByUser = trackingSeekBar
    if (player != null && prepared && request.playWhenSettled) {
      if (hostResumed) {
        try { if (!player.isPlaying) player.start() } catch (_: Throwable) { Unit }
        resumeAfterPause = false
      } else {
        resumeAfterPause = true
      }
    }
    updateProgress()
    publishProgress(currentPlaybackState(), force = true)
    if (timedOut) Toast.makeText(this, "Couldn’t seek to that time", Toast.LENGTH_SHORT).show()
    showChrome()
  }

  private fun logSeekTransition(event: String, nowUptimeMs: Long, deltaMs: Long) {
    val active = pendingSeek
    val elapsed = active?.let {
      OrionMediaPlayerSeekPolicy.SEEK_TIMEOUT_MS -
        OrionMediaPlayerSeekPolicy.remainingMs(it, nowUptimeMs)
    } ?: 0L
    val elapsedBucket = ((elapsed.coerceAtLeast(0L) / 250L).coerceAtMost(40L) * 250L)
    val magnitude = kotlin.math.abs(deltaMs)
    val deltaBucket = when {
      magnitude < 1_000L -> "<1s"
      magnitude < 3_000L -> "<3s"
      magnitude < 10_000L -> "<10s"
      else -> ">=10s"
    }
    Log.d("OrionPlayerSeek", "event=${event.take(40)} elapsedBucketMs=$elapsedBucket deltaBucket=$deltaBucket")
  }

  private fun currentPlaybackState(): String = when {
    completed -> "ended"
    buffering -> "buffering"
    !prepared -> "preparing"
    seekingByUser -> "seeking"
    try { mediaPlayer?.isPlaying == true } catch (_: Throwable) { false } -> "playing"
    else -> "paused"
  }

  private fun publishProgress(
    state: String,
    force: Boolean = false,
    code: String? = null,
    message: String? = null,
  ) {
    if (requestedAssetId.isBlank()) return
    if (state == "seeking" || state == "failed") hideOfflineUpNext()
    val now = SystemClock.elapsedRealtime()
    if (!force && now - lastProgressPublishedAt < PROGRESS_EVENT_INTERVAL_MS) return
    lastProgressPublishedAt = now
    val player = mediaPlayer
    emitProgress(
      OrionFinalizedPlayerProgress(
        assetId = requestedAssetId,
        playbackSessionId = playbackSessionId,
        state = state,
        playing = state == "playing",
        positionMs = OrionMediaPlayerSeekPolicy.displayPosition(
          safePosition(player),
          pendingSeek?.targetMs,
        ),
        durationMs = safeDuration(player),
        presentation = presentation,
        code = code,
        message = message,
      ),
    )
  }

  private fun updateSubtitle(positionMs: Long) {
    val track = subtitleTracks.getOrNull(selectedSubtitleIndex)
    val text = track?.let { OrionPlayerSubtitleParser.activeCue(it.cues, positionMs)?.text }
    if (text == lastSubtitleText) return
    lastSubtitleText = text
    subtitleView.text = text.orEmpty()
    subtitleView.visibility = if (text.isNullOrBlank()) View.GONE else View.VISIBLE
  }

  private fun prepareSubtitle(subtitle: OrionOfflinePlayerSubtitle): PreparedSubtitle? {
    val content = try {
      when {
        subtitle.document != null -> contentResolver.openInputStream(subtitle.document.uri)?.use(::readBoundedText)
        subtitle.file != null -> subtitle.file.inputStream().use(::readBoundedText)
        else -> null
      }
    } catch (_: Throwable) { null } ?: return null
    if (content.isBlank()) return null
    val cues = OrionPlayerSubtitleParser.parse(subtitle.format, content)
    if (cues.isEmpty()) return null
    return PreparedSubtitle(subtitle.id, subtitle.label, subtitle.isDefault, cues)
  }

  private fun readBoundedText(stream: InputStream): String? {
    val reader = stream.bufferedReader(Charsets.UTF_8)
    val output = StringBuilder()
    val buffer = CharArray(8_192)
    while (true) {
      val count = reader.read(buffer)
      if (count < 0) break
      output.append(buffer, 0, count)
      if (output.length > MAX_SUBTITLE_CHARS) return null
    }
    return output.toString().takeIf { '\u0000' !in it }
  }

  private fun updateSubtitleButton() {
    subtitleButton.isEnabled = subtitleTracks.isNotEmpty()
    subtitleButton.alpha = if (subtitleTracks.isNotEmpty()) 1f else 0.45f
    val friendly = selectedSubtitleLabel()
    subtitleButton.contentDescription = when {
      friendly != null -> "Subtitles: $friendly"
      subtitleTracks.isEmpty() -> "Subtitles unavailable"
      else -> "Subtitles off"
    }
    updateDockActions()
  }

  private fun selectedSubtitleLabel(): String? =
    subtitleTracks.getOrNull(selectedSubtitleIndex)?.let { friendlySubtitleLabel(it.label, selectedSubtitleIndex) }

  private fun friendlySubtitleLabel(label: String, index: Int): String {
    val cleaned = label
      .trim()
      .substringAfterLast('/')
      .substringAfterLast('\\')
      .replace(Regex("\\.(vtt|srt|ass|ssa)$", RegexOption.IGNORE_CASE), "")
      .replace(Regex("[._-]+"), " ")
      .replace(Regex("\\s+"), " ")
      .trim()
    val normalized = cleaned.lowercase()
    val languages = listOf(
      Regex("(^|[^a-z])(english|eng|en)([^a-z]|$)") to "English",
      Regex("(^|[^a-z])(urdu|urd|ur)([^a-z]|$)") to "Urdu",
      Regex("(^|[^a-z])(arabic|ara|ar)([^a-z]|$)") to "Arabic",
      Regex("(^|[^a-z])(spanish|spa|es)([^a-z]|$)") to "Spanish",
      Regex("(^|[^a-z])(french|fra|fre|fr)([^a-z]|$)") to "French",
      Regex("(^|[^a-z])(german|deu|ger|de)([^a-z]|$)") to "German",
      Regex("(^|[^a-z])(italian|ita|it)([^a-z]|$)") to "Italian",
      Regex("(^|[^a-z])(portuguese|por|pt)([^a-z]|$)") to "Portuguese",
      Regex("(^|[^a-z])(hindi|hin|hi)([^a-z]|$)") to "Hindi",
      Regex("(^|[^a-z])(korean|kor|ko)([^a-z]|$)") to "Korean",
      Regex("(^|[^a-z])(japanese|jpn|ja)([^a-z]|$)") to "Japanese",
      Regex("(^|[^a-z])(chinese|zho|chi|zh)([^a-z]|$)") to "Chinese",
      Regex("(^|[^a-z])(turkish|tur|tr)([^a-z]|$)") to "Turkish",
      Regex("(^|[^a-z])(russian|rus|ru)([^a-z]|$)") to "Russian",
      Regex("(^|[^a-z])(persian|farsi|fas|per|fa)([^a-z]|$)") to "Persian",
    )
    languages.firstOrNull { (pattern, _) -> pattern.containsMatchIn(normalized) }
      ?.let { return it.second }
    if (cleaned.isBlank() || cleaned.length > 40 || cleaned.matches(Regex("^[A-Fa-f0-9]{8,}$"))) {
      return "Subtitle ${index + 1}"
    }
    return cleaned.split(' ')
      .filter { it.isNotBlank() }
      .joinToString(" ") { word ->
        word.replaceFirstChar { character ->
          if (character.isLowerCase()) character.titlecase() else character.toString()
        }
      }
      .take(40)
  }

  private fun compactSubtitleLabel(label: String): String {
    return when (label.lowercase()) {
      "english" -> "CC EN"
      "urdu" -> "CC UR"
      "arabic" -> "CC AR"
      "spanish" -> "CC ES"
      "french" -> "CC FR"
      "german" -> "CC DE"
      "italian" -> "CC IT"
      "portuguese" -> "CC PT"
      "hindi" -> "CC HI"
      "korean" -> "CC KO"
      "japanese" -> "CC JA"
      "chinese" -> "CC ZH"
      "turkish" -> "CC TR"
      "russian" -> "CC RU"
      "persian" -> "CC FA"
      else -> "CC"
    }
  }

  private fun applyVideoTransform() {
    if (!::textureView.isInitialized || textureView.width <= 0 || textureView.height <= 0 || videoWidth <= 0 || videoHeight <= 0) return
    val viewWidth = textureView.width.toFloat()
    val viewHeight = textureView.height.toFloat()
    val widthScale = viewWidth / videoWidth.toFloat()
    val heightScale = viewHeight / videoHeight.toFloat()
    val matrix = Matrix()
    if (presentation != "stretch") {
      val scale = if (presentation == "fill") max(widthScale, heightScale) else min(widthScale, heightScale)
      val scaledWidth = videoWidth * scale
      val scaledHeight = videoHeight * scale
      matrix.setScale(scaledWidth / viewWidth, scaledHeight / viewHeight, viewWidth / 2f, viewHeight / 2f)
    }
    textureView.setTransform(matrix)
  }

  private fun updatePresentationLabel() {
    presentationView.contentDescription = "Screen fit: ${presentationLabel()}"
    updateDockActions()
  }

  private fun presentationLabel(): String = when (presentation) {
    "fill" -> "Fill"
    "stretch" -> "Stretch"
    else -> "Fit"
  }

  private fun refreshAudioTracks(player: MediaPlayer) {
    val discovered = mutableListOf<EmbeddedAudioTrack>()
    try {
      var audioOrdinal = 0
      player.trackInfo.forEachIndexed { mediaTrackIndex, trackInfo ->
        if (trackInfo.trackType != MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO) return@forEachIndexed
        val label = friendlyAudioTrackLabel(
          language = try { trackInfo.language.orEmpty() } catch (_: Throwable) { "" },
          ordinal = audioOrdinal,
        )
        discovered += EmbeddedAudioTrack(
          mediaTrackIndex = mediaTrackIndex,
          label = label,
        )
        audioOrdinal += 1
      }
    } catch (_: Throwable) {
      discovered.clear()
    }
    audioTracks = discovered
    selectedAudioTrackIndex = try {
      player.getSelectedTrack(MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO)
    } catch (_: Throwable) {
      -1
    }
    if (selectedAudioTrackIndex < 0 && audioTracks.isNotEmpty()) {
      selectedAudioTrackIndex = audioTracks.first().mediaTrackIndex
    }
    updateAudioButton()
  }

  private fun friendlyAudioTrackLabel(language: String, ordinal: Int): String {
    val normalized = language.trim().lowercase()
    val languageName = when (normalized) {
      "en", "eng", "english" -> "English"
      "ur", "urd", "urdu" -> "Urdu"
      "ko", "kor", "korean" -> "Korean"
      "ja", "jpn", "japanese" -> "Japanese"
      "zh", "zho", "chi", "chinese" -> "Chinese"
      "ar", "ara", "arabic" -> "Arabic"
      "hi", "hin", "hindi" -> "Hindi"
      "es", "spa", "spanish" -> "Spanish"
      "fr", "fra", "fre", "french" -> "French"
      "de", "deu", "ger", "german" -> "German"
      "it", "ita", "italian" -> "Italian"
      "pt", "por", "portuguese" -> "Portuguese"
      "tr", "tur", "turkish" -> "Turkish"
      "ru", "rus", "russian" -> "Russian"
      "fa", "fas", "per", "persian", "farsi" -> "Persian"
      "", "und" -> null
      else -> language.trim().takeIf { it.length <= 24 }
    }
    val suffix = "Audio ${ordinal + 1}"
    return languageName?.let { "$it · $suffix" } ?: suffix
  }

  private fun updateAudioButton() {
    if (!::audioView.isInitialized) return
    val available = prepared && audioTracks.size > 1
    audioView.isEnabled = available
    audioView.alpha = if (available) 1f else 0.45f
    val selected = audioTracks.firstOrNull {
      it.mediaTrackIndex == selectedAudioTrackIndex
    }
    audioView.contentDescription = when {
      audioTracks.isEmpty() -> "Audio track unavailable"
      audioTracks.size == 1 -> "Audio track: ${audioTracks.first().label}"
      selected != null -> "Audio track: ${selected.label}. Activate to choose another track."
      else -> "Audio tracks available. Activate to choose a track."
    }
  }

  private fun showAudioTrackSelector(focusKey: String?) {
    val player = mediaPlayer ?: return
    if (!prepared || audioTracks.size <= 1) return
    showChoicePanel(
      title = "Audio",
      detail = "Choose an embedded audio track.",
      choices = audioTracks.map { track ->
        track.mediaTrackIndex.toString() to track.label
      },
      selectedValue = selectedAudioTrackIndex.toString(),
      focusKey = focusKey,
    ) { value ->
      val requestedTrackIndex = value.toIntOrNull() ?: return@showChoicePanel
      if (audioTracks.none { it.mediaTrackIndex == requestedTrackIndex }) return@showChoicePanel
      try {
        player.selectTrack(requestedTrackIndex)
        selectedAudioTrackIndex = try {
          player.getSelectedTrack(MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO)
        } catch (_: Throwable) {
          requestedTrackIndex
        }
        if (selectedAudioTrackIndex < 0) selectedAudioTrackIndex = requestedTrackIndex
        updateAudioButton()
        audioView.sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SELECTED)
      } catch (_: Throwable) {
        Toast.makeText(this, "Audio track could not be changed", Toast.LENGTH_SHORT).show()
      }
    }
  }

  private fun applyPlaybackSpeed(player: MediaPlayer, speed: Float): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return speed == 1.0f
    val wasPlaying = try { player.isPlaying } catch (_: Throwable) { false }
    return try {
      val params = player.playbackParams
        .setSpeed(speed.coerceIn(0.5f, 2.0f))
        .setPitch(1.0f)
      player.playbackParams = params
      if (!wasPlaying) {
        try { if (player.isPlaying) player.pause() } catch (_: Throwable) { Unit }
      }
      true
    } catch (_: Throwable) {
      if (!wasPlaying) {
        try { if (player.isPlaying) player.pause() } catch (_: Throwable) { Unit }
      }
      false
    }
  }

  private fun updatePlaybackSpeedLabel() {
    val label = playbackSpeedLabel(playbackSpeed)
    speedView.contentDescription = "Playback speed: $label"
    updateDockActions()
  }

  private fun playbackSpeedLabel(speed: Float): String {
    val plain = if (speed % 1.0f == 0.0f) {
      speed.toInt().toString()
    } else {
      speed.toString().trimEnd('0').trimEnd('.')
    }
    return "$plain×"
  }

  private fun showPlaybackSpeedSelector(focusKey: String?) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val choices = listOf(
      "0.5" to "0.5×",
      "0.75" to "0.75×",
      "1.0" to "1×",
      "1.25" to "1.25×",
      "1.5" to "1.5×",
      "1.75" to "1.75×",
      "2.0" to "2×",
    )
    showChoicePanel(
      title = "Playback speed",
      detail = "Choose how fast the video plays.",
      choices = choices,
      selectedValue = playbackSpeed.toString(),
      focusKey = focusKey,
    ) { value ->
      val nextSpeed = value.toFloatOrNull()?.coerceIn(0.5f, 2.0f) ?: return@showChoicePanel
      val player = mediaPlayer ?: return@showChoicePanel
      if (!prepared) return@showChoicePanel
      if (!applyPlaybackSpeed(player, nextSpeed)) {
        Toast.makeText(this, "Playback speed is unavailable", Toast.LENGTH_SHORT).show()
        return@showChoicePanel
      }
      playbackSpeed = nextSpeed
      updatePlaybackSpeedLabel()
      speedView.sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SELECTED)
      publishProgress(currentPlaybackState(), force = true)
    }
  }

  private fun showPresentationSelector(focusKey: String?) {
    showChoicePanel(
      title = "Video sizing",
      detail = "Choose how the video fills the screen.",
      choices = listOf(
        "fit" to "Fit",
        "fill" to "Fill",
        "stretch" to "Stretch",
      ),
      selectedValue = presentation,
      focusKey = focusKey,
    ) { value ->
      if (value != presentation) {
        presentation = value
        updatePresentationLabel()
        applyVideoTransform()
        publishProgress(currentPlaybackState(), force = true)
        presentationView.sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SELECTED)
      }
    }
  }

  private fun showSubtitleSelector(focusKey: String?) {
    val choices = mutableListOf("-1" to "Off")
    subtitleTracks.forEachIndexed { index, track ->
      choices += index.toString() to friendlySubtitleLabel(track.label, index)
    }
    choices += SUBTITLE_APPEARANCE_VALUE to "Subtitle appearance"
    showChoicePanel(
      title = "Subtitles",
      detail = "Choose a subtitle track or adjust its appearance.",
      choices = choices,
      selectedValue = selectedSubtitleIndex.toString(),
      focusKey = focusKey,
      navigationValue = SUBTITLE_APPEARANCE_VALUE,
    ) { value ->
      if (value == SUBTITLE_APPEARANCE_VALUE) {
        pushPanel(PlayerPanel.SUBTITLE_APPEARANCE, value)
        return@showChoicePanel
      }
      val nextIndex = value.toIntOrNull()
        ?.takeIf { it in -1..subtitleTracks.lastIndex }
        ?: -1
      selectedSubtitleIndex = nextIndex
      lastSubtitleText = null
      subtitleView.visibility = View.GONE
      updateSubtitleButton()
      subtitleButton.sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SELECTED)
    }
  }

  private fun showSubtitleAppearanceSelector(focusKey: String?) {
    showChoicePanel(
      title = "Subtitle appearance",
      detail = "Adjust subtitle size, color, shadow, background, or position.",
      choices = listOf(
        "size" to "Text size · ${subtitleTextSize.replaceFirstChar { it.uppercase() }}",
        "color" to "Text color · ${subtitleTextColor.label}",
        "shadow" to "Text shadow · ${subtitleShadow.label}",
        "background" to "Background · ${subtitleBackground.replaceFirstChar { it.uppercase() }}",
        "position" to "Position · ${subtitlePosition.replaceFirstChar { it.uppercase() }}",
      ),
      selectedValue = null,
      focusKey = focusKey,
    ) { value ->
      when (value) {
        "size" -> pushPanel(PlayerPanel.SUBTITLE_SIZE, value)
        "color" -> pushPanel(PlayerPanel.SUBTITLE_COLOR, value)
        "shadow" -> pushPanel(PlayerPanel.SUBTITLE_SHADOW, value)
        "background" -> pushPanel(PlayerPanel.SUBTITLE_BACKGROUND, value)
        "position" -> pushPanel(PlayerPanel.SUBTITLE_POSITION, value)
      }
    }
  }

  private fun showSubtitleSizeSelector() {
    showChoicePanel(
      title = "Subtitle text size",
      detail = "Choose how large subtitles appear.",
      choices = listOf(
        "small" to "Small",
        "medium" to "Medium",
        "large" to "Large",
      ),
      selectedValue = subtitleTextSize,
    ) { value ->
      if (value !in setOf("small", "medium", "large")) return@showChoicePanel
      subtitleTextSize = value
      applySubtitleAppearance()
    }
  }

  private fun showSubtitleColorSelector() {
    showChoicePanel(
      title = "Subtitle text color",
      detail = "Choose a caption color for the current playback session.",
      choices = SubtitleTextColor.entries.map { it.name to it.label },
      selectedValue = subtitleTextColor.name,
    ) { value ->
      subtitleTextColor = SubtitleTextColor.entries.firstOrNull { it.name == value } ?: return@showChoicePanel
      applySubtitleAppearance()
    }
  }

  private fun showSubtitleShadowSelector() {
    showChoicePanel(
      title = "Subtitle text shadow",
      detail = "Use a stronger shadow to keep captions legible on bright or busy scenes.",
      choices = SubtitleShadow.entries.map { it.name to it.label },
      selectedValue = subtitleShadow.name,
    ) { value ->
      subtitleShadow = SubtitleShadow.entries.firstOrNull { it.name == value } ?: return@showChoicePanel
      applySubtitleAppearance()
    }
  }

  private fun showSubtitleBackgroundSelector() {
    showChoicePanel(
      title = "Subtitle background",
      detail = "Choose whether to add a background behind subtitle text.",
      choices = listOf(
        "off" to "Off",
        "low" to "Low",
        "medium" to "Medium",
        "high" to "High",
      ),
      selectedValue = subtitleBackground,
    ) { value ->
      if (value !in setOf("off", "low", "medium", "high")) return@showChoicePanel
      subtitleBackground = value
      applySubtitleAppearance()
    }
  }

  private fun showSubtitlePositionSelector() {
    showChoicePanel(
      title = "Subtitle position",
      detail = "Choose the subtitle height above the bottom edge.",
      choices = listOf(
        "low" to "Low",
        "standard" to "Standard",
        "high" to "High",
      ),
      selectedValue = subtitlePosition,
    ) { value ->
      if (value !in setOf("low", "standard", "high")) return@showChoicePanel
      subtitlePosition = value
      applySubtitleAppearance()
    }
  }

  private fun subtitleBottomMarginDp(): Int = if (chromeControlsVisible) {
    when (subtitlePosition) {
      "low" -> 100
      "high" -> 148
      else -> 116
    }
  } else {
    when (subtitlePosition) {
      "low" -> 32
      "high" -> 84
      else -> 52
    }
  }

  private fun boundsInRoot(view: View): Rect = Rect(0, 0, view.width, view.height).also {
    playerRoot.offsetDescendantRectToMyCoords(view, it)
  }

  private fun updateSubtitleGeometry() {
    if (!::subtitleView.isInitialized) return
    (subtitleView.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
      var bottom = dp(subtitleBottomMarginDp()) + safeInsetBottom
      if (chromeControlsVisible && ::chrome.isInitialized && dock.height > 0) {
        // Keep the visible Low, Centre and High spacing above the occupied area.
        val positionSpacing = dp(subtitleBottomMarginDp() - 100)
        val dockTop = boundsInRoot(dock).top
        val occupiedTop = if (seekPreviewView.visibility == View.VISIBLE) {
          val previewHeight = max(seekPreviewView.height, seekPreviewView.measuredHeight)
          val previewTop = dockTop - previewHeight - dp(6)
          if (seekPreviewView.height > 0) min(previewTop, seekPreviewView.y.toInt()) else previewTop
        } else dockTop
        bottom = max(bottom, playerRoot.height - occupiedTop + dp(8) + positionSpacing)
      }
      val left = dp(24) + safeInsetLeft
      val panelParams = if (panelOnRight) {
        selectorOverlayOrNull()?.getChildAt(0)?.layoutParams as? FrameLayout.LayoutParams
      } else null
      val right = if (panelParams != null) {
        max(dp(24) + safeInsetRight, panelParams.rightMargin + panelParams.width + dp(12))
      } else dp(24) + safeInsetRight
      if (playerRoot.width > 0) {
        val width = max(1, playerRoot.width - left - right)
        if (subtitleView.maxWidth != width) subtitleView.maxWidth = width
      }
      // FrameLayout applies the full margin difference to centered children.
      // Use symmetric margins and shift to the midpoint of the usable video.
      val sideMargin = min(left, right)
      subtitleView.translationX = (left - right) / 2f
      if (params.bottomMargin != bottom || params.leftMargin != sideMargin || params.rightMargin != sideMargin) {
        params.bottomMargin = bottom
        params.leftMargin = sideMargin
        params.rightMargin = sideMargin
        subtitleView.layoutParams = params
      }
    }
    positionTransportAndStatus()
  }

  private fun positionTransportAndStatus() {
    if (!::transport.isInitialized || !::chrome.isInitialized || transport.height == 0) return
    val transportBounds = boundsInRoot(transport)
    val headerBottom = boundsInRoot(playerHeader).bottom
    val transportOffset = if (chromeControlsVisible && subtitleView.visibility == View.VISIBLE && subtitleView.height > 0) {
      min(0, subtitleView.top - dp(8) - transportBounds.bottom)
        .coerceAtLeast(min(0, headerBottom + dp(4) - transportBounds.top))
    } else 0
    transport.translationY = transportOffset.toFloat()
    if (::playbackStatusOverlay.isInitialized && playbackStatusOverlay.visibility == View.VISIBLE) {
      val statusHeight = playbackStatusOverlay.height
      val top = if (chromeControlsVisible && !controlsLocked) {
        max(safeInsetTop + dp(8), transportBounds.top + transportOffset - statusHeight - dp(8))
      } else safeInsetTop + dp(12)
      playbackStatusOverlay.y = top.toFloat()
    }
  }

  private fun setChromeControlsVisible(visible: Boolean) {
    if (chromeControlsVisible == visible) return
    chromeControlsVisible = visible
    updateSubtitleGeometry()
    updateChromeAccessibility()
  }

  private fun applySubtitleAppearance() {
    if (!::subtitleView.isInitialized) return
    subtitleView.textSize = when (subtitleTextSize) {
      "small" -> 14f
      "large" -> 20f
      else -> 17f
    }
    val backgroundAlpha = when (subtitleBackground) {
      "low" -> 126
      "medium" -> 188
      "high" -> 238
      else -> 0
    }
    val textColor = subtitleTextColor.color
      ?: if (backgroundAlpha == 0) Color.WHITE else contrastTextColor(panelFillColor)
    subtitleView.setTextColor(textColor)
    subtitleView.setShadowLayer(
      dp(subtitleShadow.radiusDp).toFloat(),
      0f,
      if (subtitleShadow == SubtitleShadow.OFF) 0f else dp(1).toFloat(),
      contrastTextColor(textColor),
    )
    subtitleView.background = if (backgroundAlpha == 0) null else roundedBackground(
      alphaColor(panelFillColor, backgroundAlpha),
      borderColor,
      10,
    )
    updateSubtitleGeometry()
  }

  @Suppress("DEPRECATION")
  private fun resolveSafeInsets(insets: WindowInsets): PlayerSafeInsets {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val modern = insets.getInsets(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
      )
      return PlayerSafeInsets(
        left = modern.left,
        top = modern.top,
        right = modern.right,
        bottom = modern.bottom,
      )
    }

    val cutout = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) insets.displayCutout else null
    return PlayerSafeInsets(
      left = max(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0),
      top = max(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0),
      right = max(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0),
      bottom = max(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0),
    )
  }

  private fun selectorOverlayOrNull(): FrameLayout? =
    if (::selectorOverlay.isInitialized) selectorOverlay else null

  private fun openPanel(page: PlayerPanel, opener: View) {
    hideOfflineUpNext()
    if (controlsLocked || selectorOverlay.visibility == View.VISIBLE) return
    panelOpener = opener
    pushPanel(page, null)
  }

  private fun pushPanel(page: PlayerPanel, parentKey: String?) {
    panelStack.add(PanelEntry(page, parentKey))
    finishSwipeSeek(commit = false)
    renderPanel()
  }

  private fun renderPanel(focusKey: String? = null) {
    when (panelStack.last().page) {
      PlayerPanel.SETTINGS -> showPlayerSettings(focusKey)
      PlayerPanel.SPEED -> showPlaybackSpeedSelector(focusKey)
      PlayerPanel.AUDIO -> showAudioTrackSelector(focusKey)
      PlayerPanel.SUBTITLES -> showSubtitleSelector(focusKey)
      PlayerPanel.FIT -> showPresentationSelector(focusKey)
      PlayerPanel.SUBTITLE_APPEARANCE -> showSubtitleAppearanceSelector(focusKey)
      PlayerPanel.SUBTITLE_SIZE -> showSubtitleSizeSelector()
      PlayerPanel.SUBTITLE_COLOR -> showSubtitleColorSelector()
      PlayerPanel.SUBTITLE_SHADOW -> showSubtitleShadowSelector()
      PlayerPanel.SUBTITLE_BACKGROUND -> showSubtitleBackgroundSelector()
      PlayerPanel.SUBTITLE_POSITION -> showSubtitlePositionSelector()
    }
  }

  private fun showPlayerSettings(focusKey: String?) {
    val audio = audioTracks.find { it.mediaTrackIndex == selectedAudioTrackIndex } ?: audioTracks.singleOrNull()
    val options = listOf(
      PanelOption("speed", "Playback speed", playbackSpeedLabel(playbackSpeed), prepared && speedView.isEnabled),
      PanelOption("audio", "Audio", audio?.label ?: if (audioView.isEnabled) "Choose track" else "Unavailable", audioView.isEnabled),
      PanelOption("subtitles", "Subtitles", selectedSubtitleLabel() ?: if (subtitleButton.isEnabled) "Off" else "Unavailable", subtitleButton.isEnabled),
      PanelOption("fit", "Screen fit", presentationLabel()),
      PanelOption("lock", "Screen lock", "Off", kind = PanelOptionKind.ACTION),
    )
    showSelector("Player settings", null, options, focusKey) { key ->
      when (key) {
        "speed" -> pushPanel(PlayerPanel.SPEED, key)
        "audio" -> pushPanel(PlayerPanel.AUDIO, key)
        "subtitles" -> pushPanel(PlayerPanel.SUBTITLES, key)
        "fit" -> pushPanel(PlayerPanel.FIT, key)
        "lock" -> setControlsLocked(true)
      }
    }
  }

  private fun showChoicePanel(
    title: String,
    detail: String,
    choices: List<Pair<String, String>>,
    selectedValue: String?,
    focusKey: String? = null,
    navigationValue: String? = null,
    onSelect: (String) -> Unit,
  ) {
    val entry = panelStack.last()
    val options = choices.map { (value, label) ->
      val isChoice = selectedValue != null && value != navigationValue
      PanelOption(
        value, label,
        selected = isChoice && value == selectedValue,
        kind = if (isChoice) PanelOptionKind.CHOICE else PanelOptionKind.NAVIGATION,
      )
    }
    showSelector(title, detail, options, focusKey) { key ->
      onSelect(key)
      if (panelStack.lastOrNull() === entry) {
        if (panelStack.first().page == PlayerPanel.SETTINGS) returnFromPanel() else dismissChoicePanel()
      }
    }
  }

  private fun showSelector(
    title: String,
    detail: String?,
    options: List<PanelOption>,
    focusKey: String?,
    onSelect: (String) -> Unit,
  ) {
    val entry = panelStack.last()
    selectorOverlay.removeAllViews()
    val panel = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(12), dp(8), dp(12), dp(12))
      background = roundedBackground(panelFillColor, borderColor, 16)
      isClickable = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) accessibilityPaneTitle = title
    }
    val heading = TextView(this).apply {
      text = title
      setTextColor(contentTextColor)
      textSize = 17f
      setTypeface(typeface, Typeface.BOLD)
      isFocusable = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isAccessibilityHeading = true
    }
    val panelHeader = LinearLayout(this).apply {
      gravity = Gravity.CENTER_VERTICAL
      if (panelStack.size > 1) addView(panelButton(Glyph.BACK, "Back to previous settings", ::returnFromPanel),
        LinearLayout.LayoutParams(dp(48), dp(48)))
      addView(heading, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      addView(panelButton(Glyph.CLOSE, "Close player settings", ::dismissChoicePanel),
        LinearLayout.LayoutParams(dp(48), dp(48)))
    }
    panel.addView(panelHeader)

    var focusTarget: View = heading
    val optionList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    if (detail != null) optionList.addView(TextView(this).apply {
      text = detail
      setTextColor(secondaryTextColor)
      textSize = 12f
      setPadding(dp(4), 0, dp(4), dp(6))
    })
    for ((index, option) in options.withIndex()) {
      if (option.kind == PanelOptionKind.NAVIGATION && options.getOrNull(index - 1)?.kind == PanelOptionKind.CHOICE) {
        optionList.addView(View(this).apply {
          setBackgroundColor(mixColor(panelFillColor, contentTextColor, 0.14f))
          importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
          setMargins(dp(10), dp(4), dp(10), dp(2))
        })
      }
      val fill = if (option.selected) panelSelectionColor() else panelFillColor
      val preference = if (option.enabled) contentTextColor else secondaryTextColor
      val rowTextColor = if (contrast(preference, fill) >= 4.5) preference else contrastTextColor(fill)
      val isChoice = option.kind == PanelOptionKind.CHOICE
      val indicatorTint = readableTint(
        if (option.selected) accentColor else secondaryTextColor,
        rowTextColor, fill, fill, 3.0,
      )
      val row = TextView(this).apply {
        text = option.value?.let { "${option.label} · $it" } ?: option.label
        textSize = 14f
        setTextColor(rowTextColor)
        gravity = Gravity.START or Gravity.CENTER_VERTICAL
        val labelInset = dp(14) + dp(10)
        setPaddingRelative(dp(10) + (if (isChoice) 0 else labelInset), dp(6), dp(10), dp(6))
        compoundDrawablePadding = dp(10)
        val bullet = if (isChoice) {
          glyph(if (option.selected) Glyph.CHOICE_FILLED else Glyph.CHOICE_RING, 14, indicatorTint)
        } else null
        val chevron = if (option.kind == PanelOptionKind.NAVIGATION) {
          glyph(Glyph.PANEL_CHEVRON, 14, indicatorTint)
        } else null
        setCompoundDrawablesRelativeWithIntrinsicBounds(bullet, null, chevron, null)
        minimumHeight = dp(52)
        isEnabled = option.enabled
        isFocusable = option.enabled
        isSelected = option.selected
        if (option.enabled) setOnClickListener {
          if (panelStack.lastOrNull() === entry) onSelect(option.key)
        }
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        accessibilityDelegate = buttonAccessibility
        background = buttonBackground(fill, rowTextColor, 6)
      }
      if (option.enabled && option.key == focusKey) focusTarget = row
      optionList.addView(row, LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
      ).apply { topMargin = dp(2) })
    }
    panel.addView(ScrollView(this).apply {
      addView(optionList)
    }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

    mainHandler.removeCallbacks(hideChromeRunnable)
    hideGestureHints()
    hideGestureFeedback(immediate = true)
    hideSeekPreview()
    hidePlaybackStatus()
    selectorOverlay.setBackgroundColor(alphaColor(chromeFillColor, 166))
    selectorOverlay.visibility = View.VISIBLE
    showChrome(autoHide = false)
    selectorOverlay.addView(panel)
    positionSelector()
    updateChromeAccessibility()
    val target = focusTarget
    restoreControlFocus(target) { panelStack.lastOrNull() === entry && target.isShown }
  }

  private fun positionSelector() {
    val panel = selectorOverlayOrNull()?.getChildAt(0)
    val width = playerRoot.width - safeInsetLeft - safeInsetRight
    val height = playerRoot.height - safeInsetTop - safeInsetBottom
    if (panel != null && width > dp(24) && height > dp(24)) {
      panelOnRight = width >= dp(660) && resources.configuration.fontScale <= 1.3f
      val panelWidth = min(width - dp(24), dp(if (panelOnRight) 304 else 480))
      val maxHeight = min(height - dp(24), dp(420))
      // Keep the header outside the bounded scroller when the options exceed the safe height.
      panel.measure(
        View.MeasureSpec.makeMeasureSpec(panelWidth, View.MeasureSpec.EXACTLY),
        View.MeasureSpec.makeMeasureSpec(maxHeight, View.MeasureSpec.AT_MOST),
      )
      val panelHeight = panel.measuredHeight
      panel.layoutParams = FrameLayout.LayoutParams(
        panelWidth, panelHeight, Gravity.TOP or (if (panelOnRight) Gravity.RIGHT else Gravity.LEFT),
      ).apply {
        if (panelOnRight) {
          rightMargin = safeInsetRight + dp(12)
        } else {
          leftMargin = safeInsetLeft + (width - panelWidth) / 2
        }
        topMargin = safeInsetTop + (height - panelHeight) / 2
      }
    } else {
      panelOnRight = false
    }
    updateSubtitleGeometry()
  }

  private fun returnFromPanel() {
    if (panelStack.size <= 1) {
      dismissChoicePanel()
      return
    }
    val child = panelStack.removeAt(panelStack.lastIndex)
    renderPanel(child.parentKey)
  }

  private fun clearSelector() {
    panelStack.clear()
    panelOpener = null
    selectorOverlay.visibility = View.GONE
    selectorOverlay.removeAllViews()
    panelOnRight = false
    updateSubtitleGeometry()
    updateChromeAccessibility()
  }

  private fun dismissChoicePanel() {
    if (!::selectorOverlay.isInitialized || selectorOverlay.visibility != View.VISIBLE) return
    val opener = panelOpener?.takeIf { it.isShown } ?: playPauseView
    clearSelector()
    showChrome()
    updatePlaybackStatus()
    restoreControlFocus(opener) {
      !controlsLocked && chromeControlsVisible && selectorOverlay.visibility != View.VISIBLE
    }
  }

  private fun setControlsLocked(locked: Boolean) {
    if (locked) hideOfflineUpNext()
    if (controlsLocked == locked) {
      if (locked) showUnlockAffordance() else showChrome()
      return
    }
    controlsLocked = locked
    mainHandler.removeCallbacks(hideChromeRunnable)
    mainHandler.removeCallbacks(hideUnlockRunnable)
    if (selectorOverlayOrNull()?.visibility == View.VISIBLE) clearSelector()
    if (locked) {
      finishSwipeSeek(commit = false)
      hideSeekPreview()
      hideGestureHints()
      hideGestureFeedback(immediate = true)
      verticalGestureMode = null
      if (::chrome.isInitialized) {
        chrome.animate().cancel()
        chrome.alpha = 0f
        chrome.visibility = View.INVISIBLE
        setChromeControlsVisible(false)
      }
      showUnlockAffordance()
      restoreControlFocus(unlockView) { controlsLocked }
    } else {
      hideUnlockAffordance(immediate = true)
      showChrome()
      restoreControlFocus(lockView) { !controlsLocked && chromeControlsVisible }
    }
  }

  private fun showUnlockAffordance() {
    if (!controlsLocked || !::unlockView.isInitialized) return
    mainHandler.removeCallbacks(hideUnlockRunnable)
    unlockView.animate().cancel()
    unlockView.visibility = View.VISIBLE
    updateChromeAccessibility()
    if (reducedMotion) {
      unlockView.alpha = 1f
    } else {
      unlockView.animate()
        .alpha(1f)
        .setDuration(CHROME_FADE_MS)
        .start()
    }
    mainHandler.postDelayed(hideUnlockRunnable, UNLOCK_AUTO_HIDE_MS)
  }

  private fun hideUnlockAffordance(immediate: Boolean = false) {
    mainHandler.removeCallbacks(hideUnlockRunnable)
    if (!::unlockView.isInitialized) return
    unlockView.animate().cancel()
    if (immediate || reducedMotion) {
      unlockView.alpha = 0f
      unlockView.visibility = View.GONE
      updateChromeAccessibility()
      return
    }
    unlockView.animate()
      .alpha(0f)
      .setDuration(CHROME_FADE_MS)
      .withEndAction {
        if (::unlockView.isInitialized && unlockView.alpha <= 0.01f) {
          unlockView.visibility = View.GONE
          updateChromeAccessibility()
        }
      }
      .start()
  }

  private fun applyPresentationThemeFromIntent() {
    accentColor = parseRgbExtra(EXTRA_THEME_ACCENT, Color.rgb(229, 9, 20))
    contentTextColor = parseRgbExtra(EXTRA_THEME_TEXT, Color.rgb(244, 241, 246))
    secondaryTextColor = parseRgbExtra(EXTRA_THEME_TEXT_SECONDARY, Color.rgb(181, 174, 186))
    chromeFillColor = parseArgbExtra(EXTRA_THEME_MEDIA_SCRIM, 0xC7030308.toInt())
    panelFillColor = parseRgbExtra(EXTRA_THEME_ELEVATED, Color.rgb(16, 14, 23))
    borderColor = parseArgbExtra(EXTRA_THEME_BORDER, 0x1AFFFFFF)
    val dockColor = alphaColor(chromeFillColor, 218)
    val dockOverBlack = composite(dockColor, Color.BLACK)
    val dockOverWhite = composite(dockColor, Color.WHITE)
    chromeTextColor = contrastTextColor(dockOverWhite)
    timelineTrackColor = readableTint(chromeFillColor, chromeTextColor, dockOverBlack, dockOverWhite, 3.0)
    chromeAccentColor = readableTint(accentColor, chromeTextColor, dockOverBlack, dockOverWhite, 3.0)
    reducedMotion = intent.getBooleanExtra(EXTRA_REDUCED_MOTION, false)
  }

  private fun parseRgbExtra(key: String, fallback: Int): Int {
    val value = intent.getStringExtra(key).orEmpty().trim()
    return if (value.matches(Regex("^#[0-9A-Fa-f]{6}$"))) {
      try { Color.parseColor(value) } catch (_: Throwable) { fallback }
    } else {
      fallback
    }
  }

  private fun parseArgbExtra(key: String, fallback: Int): Int {
    val value = intent.getStringExtra(key).orEmpty().trim()
    return if (value.matches(Regex("^#[0-9A-Fa-f]{8}$"))) {
      try { Color.parseColor(value) } catch (_: Throwable) { fallback }
    } else {
      fallback
    }
  }

  private fun contrastTextColor(background: Int): Int {
    return if (contrast(Color.WHITE, background) >= contrast(Color.BLACK, background)) Color.WHITE else Color.BLACK
  }

  private fun luminance(color: Int): Double {
    fun linear(component: Int): Double {
      val channel = component / 255.0
      return if (channel <= 0.04045) channel / 12.92 else Math.pow((channel + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * linear(Color.red(color)) + 0.7152 * linear(Color.green(color)) + 0.0722 * linear(Color.blue(color))
  }

  private fun contrast(first: Int, second: Int): Double {
    val a = luminance(first)
    val b = luminance(second)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
  }

  private fun mixColor(base: Int, toward: Int, fraction: Float): Int {
    fun mix(a: Int, b: Int): Int = (a + (b - a) * fraction).toInt()
    return Color.rgb(mix(Color.red(base), Color.red(toward)), mix(Color.green(base), Color.green(toward)), mix(Color.blue(base), Color.blue(toward)))
  }

  private fun composite(foreground: Int, background: Int): Int =
    mixColor(background, foreground, Color.alpha(foreground) / 255f)

  private fun readableTint(color: Int, toward: Int, darkest: Int, lightest: Int, minimum: Double): Int {
    val darkLuminance = luminance(darkest)
    val lightLuminance = luminance(lightest)
    for (step in 0..20) {
      val candidate = mixColor(color, toward, step / 20f)
      if (luminance(candidate) !in darkLuminance..lightLuminance &&
        min(contrast(candidate, darkest), contrast(candidate, lightest)) >= minimum
      ) return candidate
    }
    return toward
  }

  private fun panelSelectionColor(): Int {
    val tint = mixColor(panelFillColor, accentColor, 0.12f)
    return if (contrast(contentTextColor, tint) >= 4.5) tint else panelFillColor
  }

  private fun panelButton(icon: Glyph, label: String, onClick: () -> Unit): TextView = button("").apply {
    background = buttonBackground(Color.TRANSPARENT, contentTextColor, 10)
    foreground = glyph(icon, 19, contentTextColor)
    contentDescription = label
    setOnClickListener { onClick() }
  }

  private fun restoreControlFocus(target: View, stillCurrent: () -> Boolean) {
    target.post {
      if (released || !hostResumed || !target.isAttachedToWindow || !target.hasWindowFocus() ||
        !target.isShown || !stillCurrent()
      ) return@post
      if (accessibilityManager.isTouchExplorationEnabled) {
        target.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
      } else if (!target.isInTouchMode) {
        target.requestFocus()
      }
    }
  }

  private fun updateChromeAccessibility() {
    if (!::selectorOverlay.isInitialized || !::unlockView.isInitialized) return
    val panelVisible = selectorOverlay.visibility == View.VISIBLE
    chrome.importantForAccessibility = if (panelVisible || controlsLocked || !chromeControlsVisible) {
      View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    } else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    chrome.descendantFocusability = if (panelVisible || controlsLocked || !chromeControlsVisible) {
      ViewGroup.FOCUS_BLOCK_DESCENDANTS
    } else ViewGroup.FOCUS_AFTER_DESCENDANTS
    val revealLabel = when {
      panelVisible -> null
      controlsLocked && unlockView.visibility != View.VISIBLE -> "Show Unlock"
      !controlsLocked && !chromeControlsVisible -> "Show playback controls"
      else -> null
    }
    playerRoot.contentDescription = revealLabel
    playerRoot.isFocusable = revealLabel != null
    playerRoot.importantForAccessibility = if (revealLabel != null) {
      View.IMPORTANT_FOR_ACCESSIBILITY_YES
    } else View.IMPORTANT_FOR_ACCESSIBILITY_NO
    playbackStatusOverlay.importantForAccessibility = if (panelVisible) {
      View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    } else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
  }

  private fun timeLabel(): TextView = chromeLabel("0:00", 12f).apply {
    fontFeatureSettings = "tnum"
    setShadowLayer(dp(2).toFloat(), 0f, dp(1).toFloat(), contrastTextColor(chromeTextColor))
    maxLines = 1
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
  }

  private fun chromeLabel(label: String, size: Float): TextView = TextView(this).apply {
    text = label
    textSize = size
    setTextColor(chromeTextColor)
    setTypeface(typeface, Typeface.BOLD)
    gravity = Gravity.CENTER
  }

  private fun dockButton(): TextView = button("").apply {
    textSize = 12f
    isSingleLine = true
    minimumWidth = dp(48)
    minimumHeight = dp(48)
    setPadding(dp(6), dp(2), dp(6), dp(2))
  }

  private fun updateDockActions() {
    if (!::dockActions.isInitialized) return
    val subtitleLabel = selectedSubtitleLabel()?.let(::compactSubtitleLabel)?.removePrefix("CC ") ?: "Off"
    val options = listOf(
      DockAction(speedView, Glyph.SPEED, playbackSpeedLabel(playbackSpeed)),
      DockAction(audioView, Glyph.SPEAKER, "Audio"),
      DockAction(subtitleButton, Glyph.CAPTIONS, subtitleLabel, selectedSubtitleIndex >= 0),
      DockAction(presentationView, Glyph.FIT, presentationLabel()),
      DockAction(lockView, Glyph.LOCK, "Lock"),
    )
    val width = dockActions.width
    val slotWidth = options.maxOf { action ->
      val labelWidth = kotlin.math.ceil(action.view.paint.measureText(action.label)).toInt()
      max(dp(48), labelWidth + dp(15) + dp(4) + action.view.paddingLeft + action.view.paddingRight)
    }
    val preferredWidth = slotWidth * options.size
    val compact = width > 0 && preferredWidth > width
    val overflow = width > 0 && width < dp(48) * options.size
    val slots = (width / dp(48)).coerceAtLeast(2)
    val actions = options + DockAction(settingsView, Glyph.SETTINGS, "Settings")
    for ((index, action) in actions.withIndex()) {
      val view = action.view
      val visible = when (view) {
        settingsView -> overflow
        lockView -> true
        else -> !overflow || index < slots - 2
      }
      val visibility = if (visible) View.VISIBLE else View.GONE
      val slot = dockActions.getChildAt(index)
      if (slot.visibility != visibility) slot.visibility = visibility
      val label = if (compact) "" else action.label
      if (view.text != label) view.text = label
      val iconState = compact to action.selected
      if (view.tag != iconState) {
        view.tag = iconState
        view.isSelected = action.selected
        val tint = if (action.selected) chromeAccentColor else chromeTextColor
        if (compact) {
          view.setCompoundDrawablesRelative(null, null, null, null)
          view.foreground = glyph(action.icon, 20, tint)
        } else {
          view.foreground = null
          addLabelGlyph(view, action.icon, 15, tint)
        }
      }
    }
  }

  private fun gestureHint(label: String, icon: Glyph): TextView = chromeLabel("$label ↕", 12f).apply {
    setPadding(dp(7), dp(5), dp(7), dp(5))
    background = filledShape(alphaColor(chromeFillColor, 224), 8)
    addLabelGlyph(this, icon, 15)
    visibility = View.GONE
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }

  private fun showGestureHints() {
    if (gestureHintsShown || !hostResumed || !prepared || seekingByUser || swipeSeek != null || controlsLocked ||
      selectorOverlay.visibility == View.VISIBLE || !::brightnessHint.isInitialized ||
      playerRoot.width - safeInsetLeft - safeInsetRight < dp(430) ||
      resources.configuration.fontScale > 1.3f
    ) return
    gestureHintsShown = true
    brightnessHint.visibility = View.VISIBLE
    volumeHint.visibility = View.VISIBLE
    mainHandler.postDelayed(hideGestureHintsRunnable, CHROME_AUTO_HIDE_MS)
  }

  private fun hideGestureHints() {
    mainHandler.removeCallbacks(hideGestureHintsRunnable)
    if (!::brightnessHint.isInitialized) return
    brightnessHint.visibility = View.GONE
    volumeHint.visibility = View.GONE
  }

  private fun edgeOverlayParams(left: Boolean) = FrameLayout.LayoutParams(
    ViewGroup.LayoutParams.WRAP_CONTENT,
    ViewGroup.LayoutParams.WRAP_CONTENT,
    Gravity.CENTER_VERTICAL or (if (left) Gravity.LEFT else Gravity.RIGHT),
  ).apply {
    leftMargin = safeInsetLeft + dp(16)
    rightMargin = safeInsetRight + dp(16)
  }

  private fun unlockParams() = FrameLayout.LayoutParams(
    ViewGroup.LayoutParams.WRAP_CONTENT,
    ViewGroup.LayoutParams.WRAP_CONTENT,
    Gravity.RIGHT or Gravity.BOTTOM,
  ).apply {
    rightMargin = safeInsetRight + dp(16)
    bottomMargin = safeInsetBottom + dp(16)
  }

  private fun shouldAutoHideChrome(): Boolean {
    if (controlsLocked || !prepared || seekingByUser || swipeSeek != null) return false
    return try { mediaPlayer?.isPlaying == true } catch (_: Throwable) { false }
  }

  private fun showChrome(autoHide: Boolean = true) {
    mainHandler.removeCallbacks(hideChromeRunnable)
    if (controlsLocked) {
      showUnlockAffordance()
      return
    }
    if (!::chrome.isInitialized) return
    chrome.animate().cancel()
    setChromeControlsVisible(true)
    chrome.visibility = View.VISIBLE
    showGestureHints()
    if (reducedMotion) {
      chrome.alpha = 1f
    } else {
      chrome.animate()
        .alpha(1f)
        .setDuration(CHROME_FADE_MS)
        .start()
    }
    if (autoHide && shouldAutoHideChrome()) {
      mainHandler.postDelayed(hideChromeRunnable, CHROME_AUTO_HIDE_MS)
    }
  }

  private fun hideChrome() {
    mainHandler.removeCallbacks(hideChromeRunnable)
    if (controlsLocked || !::chrome.isInitialized || !shouldAutoHideChrome()) return
    hideGestureHints()
    chrome.animate().cancel()
    if (reducedMotion) {
      chrome.alpha = 0f
      chrome.visibility = View.INVISIBLE
      setChromeControlsVisible(false)
      return
    }
    chrome.animate()
      .alpha(0f)
      .setDuration(CHROME_FADE_MS)
      .withEndAction {
        if (::chrome.isInitialized && shouldAutoHideChrome() && chrome.alpha <= 0.01f) {
          chrome.visibility = View.INVISIBLE
          setChromeControlsVisible(false)
        }
      }
      .start()
  }

  private fun alphaColor(color: Int, alpha: Int): Int =
    Color.argb(
      alpha.coerceIn(0, 255),
      Color.red(color),
      Color.green(color),
      Color.blue(color),
    )

  private fun cinematicChromeScrim(top: Boolean): GradientDrawable {
    val colors = if (top) {
      intArrayOf(
        alphaColor(chromeFillColor, 220),
        alphaColor(chromeFillColor, 178),
        Color.TRANSPARENT,
      )
    } else {
      intArrayOf(
        Color.TRANSPARENT,
        alphaColor(chromeFillColor, 48),
        alphaColor(chromeFillColor, 96),
      )
    }
    return GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, colors)
  }

  private fun dockActionScrim(): GradientDrawable = GradientDrawable(
    GradientDrawable.Orientation.TOP_BOTTOM,
    intArrayOf(
      alphaColor(chromeFillColor, 160),
      alphaColor(chromeFillColor, 188),
      alphaColor(chromeFillColor, 206),
    ),
  ).apply { cornerRadius = dp(13).toFloat() }

  private fun roundedBackground(
    fillColor: Int,
    strokeColor: Int,
    radiusDp: Int,
  ): GradientDrawable = GradientDrawable().apply {
    cornerRadius = dp(radiusDp).toFloat()
    setColor(fillColor)
    setStroke(dp(1), strokeColor)
  }

  private fun filledShape(fill: Int, radiusDp: Int) = GradientDrawable().apply {
    setColor(fill)
    cornerRadius = dp(radiusDp).toFloat()
  }

  private fun buttonBackground(fill: Int, foregroundColor: Int, radiusDp: Int, strokeColor: Int? = null): Drawable {
    val shapes = StateListDrawable().apply {
      addState(intArrayOf(android.R.attr.state_focused), roundedBackground(fill, foregroundColor, radiusDp))
      addState(intArrayOf(), strokeColor?.let { roundedBackground(fill, it, radiusDp) } ?: filledShape(fill, radiusDp))
    }
    return RippleDrawable(
      ColorStateList.valueOf(alphaColor(foregroundColor, 44)),
      shapes,
      filledShape(Color.WHITE, radiusDp),
    )
  }

  private fun setChromeButtonSurface(view: TextView, fill: Int, radiusDp: Int) {
    view.background = buttonBackground(fill, chromeTextColor, radiusDp)
  }

  private val buttonAccessibility = object : View.AccessibilityDelegate() {
    override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
      super.onInitializeAccessibilityNodeInfo(host, info)
      info.className = "android.widget.Button"
    }
  }

  private fun button(label: String) = chromeLabel(label, 13f).apply {
    isClickable = true
    isFocusable = true
    setPadding(dp(10), 0, dp(10), 0)
    minHeight = dp(48)
    foregroundGravity = Gravity.CENTER
    accessibilityDelegate = buttonAccessibility
    setChromeButtonSurface(this, Color.TRANSPARENT, 8)
  }

  private fun timelineDrawable(): Drawable {
    val remaining = filledShape(timelineTrackColor, 2)
    val played = ClipDrawable(filledShape(chromeAccentColor, 3), Gravity.LEFT, ClipDrawable.HORIZONTAL)
    return LayerDrawable(arrayOf<Drawable>(remaining, played)).apply {
      setId(0, android.R.id.background)
      setId(1, android.R.id.progress)
      for (index in 0..1) {
        setLayerGravity(index, Gravity.FILL_HORIZONTAL or Gravity.CENTER_VERTICAL)
        setLayerHeight(index, dp(if (index == 0) 3 else 5))
      }
    }
  }

  private fun glyph(icon: Glyph, sizeDp: Int, tint: Int = chromeTextColor): Drawable =
    PlayerGlyph(icon, dp(sizeDp), tint)

  private fun addLabelGlyph(view: TextView, icon: Glyph, sizeDp: Int, tint: Int = chromeTextColor) {
    view.compoundDrawablePadding = dp(4)
    view.setCompoundDrawablesRelativeWithIntrinsicBounds(glyph(icon, sizeDp, tint), null, null, null)
  }

  private enum class Glyph {
    BACK, CLOSE, CHOICE_FILLED, CHOICE_RING, PANEL_CHEVRON, REWIND, PLAY, PAUSE, FORWARD, REPLAY, DOWNLOAD,
    SPEED, SPEAKER, CAPTIONS, FIT, LOCK, UNLOCK, SETTINGS, SUN,
  }

  private class PlayerGlyph(private val icon: Glyph, private val size: Int, color: Int) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      this.color = color
      strokeWidth = 1.9f
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val path = Path()

    override fun getIntrinsicWidth(): Int = size
    override fun getIntrinsicHeight(): Int = size
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Suppress("DEPRECATION")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    private fun line(canvas: Canvas, vararg points: Float) {
      path.rewind()
      path.moveTo(points[0], points[1])
      for (index in 2 until points.size step 2) path.lineTo(points[index], points[index + 1])
      canvas.drawPath(path, paint)
    }

    override fun draw(canvas: Canvas) {
      val scale = min(bounds.width(), bounds.height()) / 24f
      canvas.save()
      canvas.translate(bounds.exactCenterX(), bounds.exactCenterY())
      canvas.scale(scale, scale)
      canvas.translate(-12f, -12f)
      paint.style = Paint.Style.STROKE
      when (icon) {
        // The path bounds are symmetric about the center of the circular target.
        Glyph.BACK -> line(canvas, 15f, 5.5f, 9f, 12f, 15f, 18.5f)
        Glyph.CLOSE -> {
          line(canvas, 6f, 6f, 18f, 18f)
          line(canvas, 18f, 6f, 6f, 18f)
        }
        Glyph.CHOICE_FILLED, Glyph.CHOICE_RING -> {
          if (icon == Glyph.CHOICE_FILLED) paint.style = Paint.Style.FILL
          canvas.drawCircle(12f, 12f, 6f, paint)
        }
        Glyph.PANEL_CHEVRON -> {
          val direction = if (layoutDirection == View.LAYOUT_DIRECTION_RTL) -1f else 1f
          line(canvas, 12f - 3f * direction, 6f, 12f + 3f * direction, 12f, 12f - 3f * direction, 18f)
        }
        Glyph.PLAY -> {
          paint.style = Paint.Style.FILL
          line(canvas, 8f, 4f, 20f, 12f, 8f, 20f, 8f, 4f)
        }
        Glyph.PAUSE -> {
          canvas.drawRoundRect(7.5f, 5f, 9f, 19f, 0.75f, 0.75f, paint)
          canvas.drawRoundRect(15f, 5f, 16.5f, 19f, 0.75f, 0.75f, paint)
        }
        Glyph.REWIND, Glyph.FORWARD -> {
          canvas.save()
          if (icon == Glyph.FORWARD) canvas.scale(-1f, 1f, 12f, 0f)
          canvas.drawArc(6f, 3f, 18f, 15f, 190f, 180f, false, paint)
          line(canvas, 3.5f, 6.2f, 5.9f, 8f, 8.4f, 6.2f)
          canvas.restore()
          paint.style = Paint.Style.FILL
          paint.textAlign = Paint.Align.CENTER
          paint.textSize = 9f
          paint.typeface = Typeface.DEFAULT_BOLD
          canvas.drawText("10", 12f, 20f, paint)
        }
        Glyph.REPLAY -> {
          canvas.drawArc(4.5f, 4.5f, 19.5f, 19.5f, 206f, 305f, false, paint)
          line(canvas, 3f, 5f, 5f, 9f, 9f, 7f)
        }
        Glyph.DOWNLOAD -> {
          line(canvas, 12f, 4f, 12f, 15f, 7f, 10f)
          line(canvas, 12f, 15f, 17f, 10f)
          line(canvas, 5f, 20f, 19f, 20f)
        }
        Glyph.SPEED -> {
          canvas.drawArc(3f, 5f, 21f, 23f, 182f, 176f, false, paint)
          line(canvas, 12f, 14f, 16f, 9f)
        }
        Glyph.SPEAKER -> {
          line(canvas, 4f, 9f, 8f, 9f, 13f, 5f, 13f, 19f, 8f, 15f, 4f, 15f, 4f, 9f)
          canvas.drawArc(12f, 6f, 22f, 18f, -63f, 126f, false, paint)
        }
        Glyph.CAPTIONS -> {
          canvas.drawRoundRect(2.5f, 5f, 21.5f, 19f, 2f, 2f, paint)
          canvas.drawArc(5.5f, 9.5f, 10.5f, 14.5f, 50f, 260f, false, paint)
          canvas.drawArc(13.5f, 9.5f, 18.5f, 14.5f, 50f, 260f, false, paint)
        }
        Glyph.FIT -> {
          for (index in 0..3) {
            line(canvas, 4f, 9f, 4f, 4f, 9f, 4f)
            canvas.rotate(90f, 12f, 12f)
          }
        }
        Glyph.LOCK, Glyph.UNLOCK -> {
          canvas.drawRoundRect(5f, 10f, 19f, 20f, 2f, 2f, paint)
          val left = if (icon == Glyph.UNLOCK) 11f else 8.5f
          canvas.drawArc(left, 3f, left + 7f, 13f, 180f, 180f, false, paint)
          line(canvas, left, 8f, left, 10f)
          canvas.drawPoint(12f, 15f, paint)
        }
        Glyph.SETTINGS, Glyph.SUN -> {
          val settings = icon == Glyph.SETTINGS
          canvas.drawCircle(12f, 12f, if (settings) 7.1f else 4f, paint)
          if (settings) canvas.drawCircle(12f, 12f, 2.7f, paint)
          for (index in 0..7) {
            line(canvas, 12f, 2.2f, 12f, if (settings) 4.9f else 5.5f)
            canvas.rotate(45f, 12f, 12f)
          }
        }
      }
      canvas.restore()
    }
  }

  private fun finishWithPlaybackResult(naturalCompletion: Boolean = false, successorAssetId: String? = null) {
    hideOfflineUpNext()
    val player = mediaPlayer
    publishProgress(if (completed) "ended" else "paused", force = true)
    val data = Intent()
      .putExtra(RESULT_POSITION_MS, safePosition(player))
      .putExtra(RESULT_DURATION_MS, safeDuration(player))
      .putExtra(RESULT_COMPLETED, completed)
      .putExtra(RESULT_NATURAL_COMPLETION, naturalCompletion && completed)
      .putExtra(RESULT_PLAYBACK_SESSION_ID, playbackSessionId)
      .putExtra(RESULT_UP_NEXT_ASSET_ID, successorAssetId)
      .putExtra(RESULT_PRESENTATION, presentation)
    setResult(RESULT_OK, data)
    finish()
  }

  private fun fail(code: String, message: String) {
    if (isFinishing || released) return
    publishProgress("failed", force = true, code = code, message = message)
    val data = Intent()
      .putExtra(RESULT_POSITION_MS, safePosition(mediaPlayer))
      .putExtra(RESULT_DURATION_MS, safeDuration(mediaPlayer))
      .putExtra(RESULT_COMPLETED, false)
      .putExtra(RESULT_PLAYBACK_SESSION_ID, playbackSessionId)
      .putExtra(RESULT_PRESENTATION, presentation)
      .putExtra(RESULT_CODE, code.take(120))
      .putExtra(RESULT_MESSAGE, message.take(240))
    setResult(RESULT_CANCELED, data)
    finish()
  }

  private fun releasePlayer() {
    mainHandler.removeCallbacks(progressTicker)
    mainHandler.removeCallbacks(seekTimeoutRunnable)
    mainHandler.removeCallbacks(hideGestureFeedbackRunnable)
    hideSeekPreview()
    hidePlaybackStatus()
    hideGestureFeedback(immediate = true)
    mainHandler.removeCallbacks(hideUnlockRunnable)
    cancelSeekObservation()
    pendingSeek = null
    issuedSeek = null
    trackingSeekBar = false
    swipeSeek = null
    seekingByUser = false
    playerGeneration += 1L
    prepared = false
    audioTracks = emptyList()
    selectedAudioTrackIndex = -1
    updateAudioButton()
    try { mediaPlayer?.setSurface(null) } catch (_: Throwable) { Unit }
    try { mediaPlayer?.release() } catch (_: Throwable) { Unit }
    mediaPlayer = null
  }

  private fun safePosition(player: MediaPlayer?): Long {
    if (!prepared || player == null) return 0L
    return try {
      player.currentPosition.toLong().coerceAtLeast(0L)
    } catch (_: Throwable) { 0L }
  }

  private fun safeDuration(player: MediaPlayer?): Long {
    if (!prepared || player == null) return 0L
    return try {
      player.duration.toLong().coerceAtLeast(0L)
    } catch (_: Throwable) { 0L }
  }

  private fun enterImmersiveMode() {
    @Suppress("DEPRECATION")
    window.decorView.systemUiVisibility =
      View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
        View.SYSTEM_UI_FLAG_FULLSCREEN or
        View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
        View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
        View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  }

  private fun formatTime(milliseconds: Long): String {
    val totalSeconds = (milliseconds.coerceAtLeast(0L) / 1_000L)
    val seconds = totalSeconds % 60L
    val minutes = (totalSeconds / 60L) % 60L
    val hours = totalSeconds / 3_600L
    return if (hours > 0L) "%d:%02d:%02d".format(hours, minutes, seconds) else "%d:%02d".format(minutes, seconds)
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

  private enum class PlayerPanel {
    SETTINGS, SPEED, AUDIO, SUBTITLES, FIT, SUBTITLE_APPEARANCE,
    SUBTITLE_SIZE, SUBTITLE_COLOR, SUBTITLE_SHADOW, SUBTITLE_BACKGROUND, SUBTITLE_POSITION,
  }

  private enum class SubtitleTextColor(val label: String, val color: Int?) {
    AUTOMATIC("Automatic", null),
    WHITE("White", Color.WHITE),
    WARM_YELLOW("Warm yellow", Color.rgb(255, 224, 130)),
    LIGHT_CYAN("Light cyan", Color.rgb(167, 239, 255)),
  }

  private enum class SubtitleShadow(val label: String, val radiusDp: Int) {
    OFF("Off", 0),
    SOFT("Soft", 2),
    STRONG("Strong", 4),
  }

  private data class SwipeSeek(val startMs: Long, val durationMs: Long, val width: Int, var targetMs: Long)

  private data class PanelEntry(val page: PlayerPanel, val parentKey: String?)

  private enum class PanelOptionKind { CHOICE, NAVIGATION, ACTION }

  private data class PanelOption(
    val key: String,
    val label: String,
    val value: String? = null,
    val enabled: Boolean = true,
    val selected: Boolean = false,
    val kind: PanelOptionKind = PanelOptionKind.NAVIGATION,
  )

  private data class DockAction(
    val view: TextView,
    val icon: Glyph,
    val label: String,
    val selected: Boolean = false,
  )

  private data class PlayerSafeInsets(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int,
  )

  private data class EmbeddedAudioTrack(
    val mediaTrackIndex: Int,
    val label: String,
  )

  private data class PreparedSubtitle(
    val id: String,
    val label: String,
    val isDefault: Boolean,
    val cues: List<OrionPlayerSubtitleCue>,
  )

  companion object {
    const val EXTRA_ASSET_ID = "orion.player.assetId"
    const val EXTRA_INITIAL_POSITION_MS = "orion.player.initialPositionMs"
    const val EXTRA_TITLE = "orion.player.title"
    const val EXTRA_PRESENTATION = "orion.player.presentation"
    const val EXTRA_THEME_ACCENT = "orion.player.theme.accent"
    const val EXTRA_THEME_ON_ACCENT = "orion.player.theme.onAccent"
    const val EXTRA_THEME_TEXT = "orion.player.theme.text"
    const val EXTRA_THEME_TEXT_SECONDARY = "orion.player.theme.textSecondary"
    const val EXTRA_THEME_MEDIA_SCRIM = "orion.player.theme.mediaScrim"
    const val EXTRA_THEME_SURFACE = "orion.player.theme.surface"
    const val EXTRA_THEME_ELEVATED = "orion.player.theme.elevated"
    const val EXTRA_THEME_BORDER = "orion.player.theme.border"
    const val EXTRA_REDUCED_MOTION = "orion.player.theme.reducedMotion"

    const val EXTRA_PLAYBACK_SESSION_ID = "orion.player.playbackSessionId"
    const val EXTRA_UP_NEXT = "orion.player.upNext"
    const val RESULT_PLAYBACK_SESSION_ID = "orion.player.result.playbackSessionId"
    const val RESULT_UP_NEXT_ASSET_ID = "orion.player.result.upNextAssetId"
    const val RESULT_POSITION_MS = "orion.player.result.positionMs"
    const val RESULT_DURATION_MS = "orion.player.result.durationMs"
    const val RESULT_COMPLETED = "orion.player.result.completed"
    const val RESULT_NATURAL_COMPLETION = "orion.player.result.naturalCompletion"
    const val RESULT_PRESENTATION = "orion.player.result.presentation"
    const val RESULT_CODE = "orion.player.result.code"
    const val RESULT_MESSAGE = "orion.player.result.message"

    private const val MAX_SUBTITLE_CHARS = 10 * 1024 * 1024
    private const val PROGRESS_EVENT_INTERVAL_MS = 1_000L
    private const val CHROME_AUTO_HIDE_MS = 2_800L
    private const val CHROME_FADE_MS = 180L
    private const val UNLOCK_AUTO_HIDE_MS = 1_800L
    private const val GESTURE_FEEDBACK_HIDE_MS = 900L
    private const val SEEKING_STATUS_DELAY_MS = 350L
    private const val GESTURE_METER_HEIGHT_DP = 72
    private const val VERTICAL_GESTURE_START_DP = 18
    private const val SWIPE_SEEK_START_DP = 18
    private const val SWIPE_SEEK_SPAN_MS = 120_000L
    private const val TIMELINE_PROGRESS_MAX = 10_000
    private const val MIN_WINDOW_BRIGHTNESS = 0.05f
    private const val TRANSPORT_SEEK_MS = 10_000L
    private const val DOUBLE_TAP_SEEK_MS = 10_000L
    private const val SUBTITLE_APPEARANCE_VALUE = "__appearance__"
    @Volatile private var progressListener: ((OrionFinalizedPlayerProgress) -> Unit)? = null

    fun setProgressListener(listener: ((OrionFinalizedPlayerProgress) -> Unit)?) {
      progressListener = listener
    }

    private fun emitProgress(progress: OrionFinalizedPlayerProgress) {
      progressListener?.invoke(progress)
    }

    fun createIntent(
      context: Context,
      assetId: String,
      initialPositionMs: Long,
      title: String,
      presentation: String,
      themeAccent: String,
      themeOnAccent: String,
      themeText: String,
      themeTextSecondary: String,
      themeMediaScrim: String,
      themeSurface: String,
      themeElevated: String,
      themeBorder: String,
      reducedMotion: Boolean,
      playbackSessionId: String,
      upNext: String?,
    ): Intent = Intent(context, OrionPlayerActivity::class.java).apply {
      putExtra(EXTRA_ASSET_ID, assetId)
      putExtra(EXTRA_PLAYBACK_SESSION_ID, playbackSessionId)
      putExtra(EXTRA_UP_NEXT, upNext)
      putExtra(EXTRA_INITIAL_POSITION_MS, initialPositionMs.coerceAtLeast(0L))
      putExtra(EXTRA_TITLE, title)
      putExtra(EXTRA_PRESENTATION, presentation)
      putExtra(EXTRA_THEME_ACCENT, themeAccent)
      putExtra(EXTRA_THEME_ON_ACCENT, themeOnAccent)
      putExtra(EXTRA_THEME_TEXT, themeText)
      putExtra(EXTRA_THEME_TEXT_SECONDARY, themeTextSecondary)
      putExtra(EXTRA_THEME_MEDIA_SCRIM, themeMediaScrim)
      putExtra(EXTRA_THEME_SURFACE, themeSurface)
      putExtra(EXTRA_THEME_ELEVATED, themeElevated)
      putExtra(EXTRA_THEME_BORDER, themeBorder)
      putExtra(EXTRA_REDUCED_MOTION, reducedMotion)
    }
  }
}
