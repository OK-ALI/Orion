package expo.modules.orionappicon

import android.app.Activity
import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Reconcile independently of JS and without modifying MainActivity or holding the splash. */
class OrionAppIconPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) = LauncherIconRuntime.reconcile(application)
    })

  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onResume(activity: Activity) = LauncherIconRuntime.reconcile(activity)
    })
}
