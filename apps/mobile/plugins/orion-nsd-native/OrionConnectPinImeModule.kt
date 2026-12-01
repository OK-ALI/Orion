package com.okali.orion.smartconnect

import android.os.Build
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.R
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.views.textinput.ReactEditText

/** A one-shot keyboard request scoped to the active Connect PIN editor's own dialog window. */
class OrionConnectPinImeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private var pending: PinImeRequest? = null

  override fun getName() = "OrionConnectPinIme"

  @ReactMethod
  fun showPinKeyboard(tag: Int, requestId: Int, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val editor = try {
        UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, tag)?.resolveView(tag) as? ReactEditText
      } catch (_: IllegalViewOperationException) {
        null
      }
      if (editor == null || editor.getTag(R.id.view_tag_native_id) != "orion-connect-pairing-pin") {
        promise.resolve(false)
        return@runOnUiThread
      }
      pending?.finish(false)
      val request = PinImeRequest(editor, requestId, promise)
      pending = request
      request.start()
    }
  }

  @ReactMethod
  fun cancelPinKeyboard(requestId: Int) {
    UiThreadUtil.runOnUiThread {
      pending?.takeIf { it.id == requestId }?.finish(false)
    }
  }

  override fun invalidate() {
    UiThreadUtil.runOnUiThread { pending?.finish(false) }
    super.invalidate()
  }

  private inner class PinImeRequest(
    private val editor: ReactEditText,
    val id: Int,
    private val promise: Promise,
  ) : View.OnAttachStateChangeListener, ViewTreeObserver.OnWindowFocusChangeListener {
    private var observer: ViewTreeObserver? = null
    private val show = Runnable {
      if (pending !== this || !editor.isAttachedToWindow || !editor.hasWindowFocus()) return@Runnable
      if (!editor.isShown || !editor.isEnabled || (!editor.hasFocus() && !editor.requestFocus())) {
        finish(false)
        return@Runnable
      }
      if (ViewCompat.getRootWindowInsets(editor)?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
        finish(true)
        return@Runnable
      }
      // Address this dialog's IME. The activity's insets controller belongs to a different window.
      val controller = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) editor.windowInsetsController else null
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && controller != null) {
        controller.show(WindowInsets.Type.ime())
        finish(true)
      } else {
        val ime = editor.context.getSystemService(InputMethodManager::class.java)
        finish(ime?.showSoftInput(editor, 0) == true)
      }
    }

    fun start() {
      editor.addOnAttachStateChangeListener(this)
      if (editor.isAttachedToWindow) onViewAttachedToWindow(editor)
    }

    override fun onViewAttachedToWindow(view: View) {
      val tree = view.viewTreeObserver
      observer = tree
      tree.addOnWindowFocusChangeListener(this)
      onWindowFocusChanged(view.hasWindowFocus())
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
      editor.removeCallbacks(show)
      if (hasFocus && pending === this) editor.post(show)
    }

    override fun onViewDetachedFromWindow(view: View) = finish(false)

    fun finish(requested: Boolean) {
      if (pending !== this) return
      pending = null
      editor.removeCallbacks(show)
      editor.removeOnAttachStateChangeListener(this)
      observer?.takeIf { it.isAlive }?.removeOnWindowFocusChangeListener(this)
      promise.resolve(requested)
    }
  }
}
