package expo.modules.orionappicon

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.PatternMatcher
import android.util.Log
import java.io.Closeable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Private component with no filters. Changing only its state keeps launcher aliases intact. */
class OrionLauncherRefreshMarker : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = Unit
}

internal class OneUiLauncherRefresh private constructor(
  private val context: Context,
  private val outgoing: ComponentName,
  private val incoming: ComponentName,
) : BroadcastReceiver(), Closeable {
  private val marker = ComponentName(context, OrionLauncherRefreshMarker::class.java)
  private val aliasEvent = CountDownLatch(1)
  private val markerEvent = CountDownLatch(1)

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_PACKAGE_CHANGED ||
        intent.data?.schemeSpecificPart != context.packageName ||
        intent.getIntExtra(Intent.EXTRA_UID, -1) != context.applicationInfo.uid) return
    val changed = intent.getStringArrayExtra(Intent.EXTRA_CHANGED_COMPONENT_NAME_LIST) ?: return
    if (outgoing.className in changed && incoming.className in changed) aliasEvent.countDown()
    if (changed.size == 1 && changed[0] == marker.className) markerEvent.countDown()
  }

  // Called on the icon worker. The first broadcast must leave PackageManager's queue
  // before the marker change, or Android can combine the two events.
  fun requestFollowUp(stillSelected: () -> Boolean) {
    try {
      if (!aliasEvent.await(WAIT_SECONDS, TimeUnit.SECONDS)) {
        Log.w(TAG, "Launcher component notification timed out")
        return
      }
      if (!stillSelected()) return
      val manager = context.packageManager
      val next = when (manager.getComponentEnabledSetting(marker)) {
        PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED -> PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        else -> return
      }
      manager.setComponentEnabledSetting(marker, next, FLAGS)
      // Wait for the distinct framework event before releasing the serial worker.
      // Framework delivery does not acknowledge One UI rendering the Apps drawer.
      if (markerEvent.await(WAIT_SECONDS, TimeUnit.SECONDS)) {
        Log.i(TAG, "Follow-up package notification delivered")
      } else {
        Log.w(TAG, "Follow-up package notification timed out")
      }
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    } catch (error: RuntimeException) {
      Log.w(TAG, "Follow-up package notification unavailable", error)
    }
  }

  override fun close() {
    context.unregisterReceiver(this)
  }

  companion object {
    private const val TAG = "OrionLauncherRefresh"
    private const val ONE_UI_HOME = "com.sec.android.app.launcher"
    private const val WAIT_SECONDS = 3L
    internal const val FLAGS = PackageManager.DONT_KILL_APP or PackageManager.SYNCHRONOUS

    @Suppress("DEPRECATION")
    fun open(context: Context, outgoing: ComponentName, incoming: ComponentName): OneUiLauncherRefresh? {
      if (!Build.MANUFACTURER.equals("samsung", ignoreCase = true)) return null
      return try {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        if (context.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)
            ?.activityInfo?.packageName != ONE_UI_HOME) return null
        val receiver = OneUiLauncherRefresh(context, outgoing, incoming)
        // ACTION_PACKAGE_CHANGED is protected by Android. Observe only this package and UID.
        val filter = IntentFilter(Intent.ACTION_PACKAGE_CHANGED).apply {
          addDataScheme("package")
          addDataSchemeSpecificPart(context.packageName, PatternMatcher.PATTERN_LITERAL)
        }
        context.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        receiver
      } catch (error: RuntimeException) {
        Log.w(TAG, "Launcher package notification observer unavailable", error)
        null
      }
    }
  }
}
