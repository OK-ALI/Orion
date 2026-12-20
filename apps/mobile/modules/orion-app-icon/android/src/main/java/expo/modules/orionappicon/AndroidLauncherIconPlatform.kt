package expo.modules.orionappicon

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.UserManager

@Suppress("DEPRECATION")
internal class AndroidLauncherIconPlatform(private val context: Context) : LauncherPlatform {
  private val manager = context.packageManager
  private val packageName = "com.okali.orion"
  private val target = "$packageName.MainActivity"
  private val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(packageName)
  private val components = LauncherIcon.entries.associateWith { ComponentName(packageName, "$packageName.${it.suffix}") }
  override val apiLevel: Int get() = Build.VERSION.SDK_INT

  override fun inspect(): LauncherSnapshot {
    check(context.packageName == packageName)
    val application = manager.getApplicationInfo(packageName, 0)
    val users = checkNotNull(context.getSystemService(UserManager::class.java))
    val allowed = application.enabled && (application.flags and ApplicationInfo.FLAG_SUSPENDED) == 0 &&
      users.isUserUnlocked && !users.hasUserRestriction(UserManager.DISALLOW_APPS_CONTROL)
    val identities = components.entries.associate { (icon, name) -> name.className to icon }
    val declared = manager.queryIntentActivities(launcherIntent, PackageManager.MATCH_DISABLED_COMPONENTS)
    check(declared.size == identities.size && declared.map { it.activityInfo.name }.toSet() == identities.keys)
    check(declared.all {
      val activity = it.activityInfo
      activity.packageName == packageName && activity.targetActivity == target && activity.exported &&
        activity.applicationInfo.uid == application.uid
    })
    val matches = manager.queryIntentActivities(launcherIntent, 0)
    check(matches.map { it.activityInfo.name }.distinct().size == matches.size)
    val resolved = matches.map { checkNotNull(identities[it.activityInfo.name]) }.toSet()
    if (allowed) {
      val enabled = components.filter { (icon, name) ->
        when (manager.getComponentEnabledSetting(name)) {
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED -> false
          PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> icon == LauncherIcon.CLASSIC
          else -> error("Unexpected launcher component state")
        }
      }.keys
      check(enabled == resolved)
    }
    return LauncherSnapshot(resolved, allowed)
  }

  override fun updateAtomically(changes: List<LauncherChange>) {
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
    check(changes.size == components.size && changes.map { it.icon }.toSet() == components.keys &&
      changes.count { it.enabled } == 1)
    val before = inspect()
    check(before.mutationAllowed)
    val selected = changes.single { it.enabled }.icon
    val batch = changes.map { change ->
      PackageManager.ComponentEnabledSetting(
        components.getValue(change.icon),
        if (change.enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
        PackageManager.DONT_KILL_APP or PackageManager.SYNCHRONOUS,
      )
    }
    val refresh = before.single?.takeIf { it != selected }?.let { previous ->
      OneUiLauncherRefresh.open(context, components.getValue(previous), components.getValue(selected))
    }
    refresh.use {
      manager.setComponentEnabledSettings(batch)
      refresh?.requestFollowUp {
        val state = inspect()
        state.mutationAllowed && state.single == selected
      }
    }
  }
}
