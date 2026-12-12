package com.okali.orion.libraryexchange

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.UUID
import java.util.concurrent.Executors

class OrionLibraryFileProvider : FileProvider() {
  override fun getType(uri: Uri): String = "application/vnd.orion.library+json"
}
class OrionLibraryExchangePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(OrionLibraryExchangeModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

/** Only explicit document intents; no broad storage permission or file:// URI. */
class OrionLibraryExchangeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  companion object {
    private const val MIME = "application/vnd.orion.library+json"
    private const val LIMIT = 2_000_000
    private const val OPEN = 43171
    private const val SAVE = 43172
  }
  private val executor = Executors.newSingleThreadExecutor()
  private var request: Promise? = null
  private var requestCode = 0
  private var saveBytes: ByteArray? = null
  private var pendingIntent: Intent? = null
  private var initialChecked = false
  override fun getName() = "OrionLibraryExchange"
  private fun error(p: Promise) = p.reject("LIBRARY_FILE_UNAVAILABLE", "Orion could not verify the library file operation.")
  private fun bytes(text: String): ByteArray = text.toByteArray(Charsets.UTF_8).also { require(it.isNotEmpty() && it.size <= LIMIT) }
  private fun validName(name: String): Boolean {
    val suffix = ".orion.json"
    if (!name.endsWith(suffix) || name.toByteArray(Charsets.UTF_8).size > 180) return false
    val stem = name.removeSuffix(suffix)
    return stem.isNotBlank() && !stem.startsWith('.') && !stem.endsWith('.') && stem == stem.trim()
      && stem.none { it.code < 32 || it.code in 127..159 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 || it in "<>:\"/\\|?*" }
      && !Regex("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|[.])").containsMatchIn(stem)
  }
  private fun read(uri: Uri): String {
    require(uri.scheme == "content")
    val stream = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException()
    val output = ByteArrayOutputStream()
    stream.use { input ->
      val buffer = ByteArray(8192)
      while (true) {
        val n = input.read(buffer)
        if (n == -1) break
        require(output.size() + n <= LIMIT)
        output.write(buffer, 0, n)
      }
    }
    return Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
  }
  @Suppress("DEPRECATION")
  private fun supported(intent: Intent?): Uri? {
    if (intent == null || intent.type != MIME) return null
    val uri = when (intent.action) {
      Intent.ACTION_VIEW -> intent.data
      Intent.ACTION_SEND -> intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
      else -> null
    }
    return uri?.takeIf { it.scheme == "content" }
  }
  private val activityListener = object : BaseActivityEventListener() {
    override fun onNewIntent(intent: Intent) {
      if (supported(intent) == null) return
      pendingIntent = intent
      initialChecked = true
      context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("OrionLibraryIncoming", null)
    }
    override fun onActivityResult(activity: Activity, code: Int, result: Int, data: Intent?) {
      if (code != requestCode) return
      val p = request ?: return
      val content = saveBytes
      request = null; requestCode = 0; saveBytes = null
      if (result != Activity.RESULT_OK) { p.resolve(null); return }
      val uri = data?.data
      if (uri == null || uri.scheme != "content") { error(p); return }
      executor.execute {
        try {
          if (code == OPEN) p.resolve(read(uri))
          else {
            require(content != null)
            val out = context.contentResolver.openOutputStream(uri, "wt") ?: throw IllegalStateException()
            out.use { it.write(content); it.flush() }
            require(read(uri).toByteArray(Charsets.UTF_8).contentEquals(content))
            p.resolve(true)
          }
        } catch (_: Throwable) { error(p) }
      }
    }
  }
  init { context.addActivityEventListener(activityListener) }
  private fun launch(code: Int, intent: Intent, content: ByteArray?, promise: Promise) {
    val activity = context.currentActivity ?: run { error(promise); return }
    activity.runOnUiThread {
      if (request != null) { error(promise); return@runOnUiThread }
      request = promise; requestCode = code; saveBytes = content
      try { activity.startActivityForResult(intent, code) }
      catch (_: Throwable) { request = null; requestCode = 0; saveBytes = null; error(promise) }
    }
  }
  @ReactMethod fun pick(promise: Promise) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
      .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(MIME, "application/json", "application/octet-stream"))
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    launch(OPEN, intent, null, promise)
  }
  @ReactMethod fun save(text: String, name: String, promise: Promise) {
    try {
      require(validName(name))
      val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(MIME)
        .putExtra(Intent.EXTRA_TITLE, name).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      launch(SAVE, intent, bytes(text), promise)
    } catch (_: Throwable) { error(promise) }
  }
  @ReactMethod fun share(text: String, name: String, promise: Promise) {
    val activity = context.currentActivity ?: run { error(promise); return }
    executor.execute {
      try {
        require(validName(name)); val content = bytes(text)
        val cache = File(context.cacheDir, "orion-library-share").apply { mkdirs() }
        cache.listFiles()?.filter { it.isDirectory && System.currentTimeMillis() - it.lastModified() > 86_400_000L }?.forEach { it.deleteRecursively() }
        val dir = File(cache, UUID.randomUUID().toString()).apply { require(mkdir()) }
        val file = File(dir, name).apply { require(canonicalFile.parentFile == dir.canonicalFile && createNewFile()); writeBytes(content) }
        require(file.readBytes().contentEquals(content))
        val uri = FileProvider.getUriForFile(context, context.packageName + ".orion.library.files", file)
        val intent = Intent(Intent.ACTION_SEND).setType(MIME).putExtra(Intent.EXTRA_STREAM, uri)
        intent.setClipData(ClipData.newRawUri(name, uri))
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        activity.runOnUiThread {
          try { activity.startActivity(Intent.createChooser(intent, "Share Orion library")); promise.resolve(true) }
          catch (_: Throwable) { error(promise) }
        }
      } catch (_: Throwable) { error(promise) }
    }
  }
  @ReactMethod fun takeIncoming(promise: Promise) {
    val activity = context.currentActivity ?: run { promise.resolve(null); return }
    activity.runOnUiThread {
      val intent = pendingIntent ?: if (!initialChecked) activity.intent else null
      pendingIntent = null; initialChecked = true
      val uri = supported(intent)
      if (uri == null) { promise.resolve(null); return@runOnUiThread }
      executor.execute { try { promise.resolve(read(uri)) } catch (_: Throwable) { error(promise) } }
    }
  }
  override fun invalidate() {
    context.removeActivityEventListener(activityListener)
    request?.let { error(it) }; request = null; saveBytes = null; pendingIntent = null
    executor.shutdownNow()
    super.invalidate()
  }
}
