package expo.modules.orionappicon

import android.app.Application
import android.content.Context
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

class OrionAppIconModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OrionAppIcon")
    AsyncFunction("readState") { promise: Promise -> dispatch(promise) { it.read() } }
    AsyncFunction("applyIcon") { id: String, promise: Promise -> dispatch(promise) { it.apply(id) } }
    AsyncFunction("reconcile") { promise: Promise -> dispatch(promise) { it.reconcile() } }
  }

  private fun dispatch(promise: Promise, operation: (LauncherIconEngine) -> LauncherResult) {
    val context = appContext.reactContext?.applicationContext
    if (context == null) {
      promise.resolve(LauncherResult("unavailable", null, false).bridgeValue())
      return
    }
    LauncherIconRuntime.execute(context, operation) { promise.resolve(it.bridgeValue()) }
  }

  private fun LauncherResult.bridgeValue() = mapOf("status" to status, "activeId" to active?.id, "canSwitch" to canSwitch)
}

/** One engine and a serial worker for this process and Android profile. */
internal object LauncherIconRuntime {
  private val worker = Executors.newSingleThreadExecutor()
  private var engine: LauncherIconEngine? = null

  fun execute(context: Context, operation: (LauncherIconEngine) -> LauncherResult, deliver: (LauncherResult) -> Unit) {
    worker.execute {
      val result = try {
        if (Build.VERSION.SDK_INT >= 28) check(Application.getProcessName() == context.packageName)
        val owner = engine ?: LauncherIconEngine(AndroidLauncherIconPlatform(context), FileLauncherJournal(context))
          .also { engine = it }
        operation(owner)
      } catch (_: Exception) {
        LauncherResult("unavailable", null, false)
      }
      deliver(result)
    }
  }

  fun reconcile(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      execute(context.applicationContext, { it.reconcile() }) { }
    }
  }
}
