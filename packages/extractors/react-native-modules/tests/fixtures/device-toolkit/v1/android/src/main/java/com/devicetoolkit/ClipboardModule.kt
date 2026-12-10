package com.devicetoolkit

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule

@ReactModule(name = ClipboardModule.NAME)
class ClipboardModule(reactContext: ReactApplicationContext) : NativeClipboardSpec(reactContext) {
  private val clipboard = reactContext.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager

  init {
    clipboard.addPrimaryClipChangedListener {
      emitOnClipboardChanged(clipboard.primaryClip?.getItemAt(0)?.text?.toString() ?: "")
    }
  }

  override fun getName() = NAME

  override fun getString(promise: Promise) {
    promise.resolve(clipboard.primaryClip?.getItemAt(0)?.text?.toString() ?: "")
  }

  override fun setString(content: String) {
    clipboard.setPrimaryClip(ClipData.newPlainText(null, content))
  }

  override fun hasStrings(promise: Promise) {
    promise.resolve(clipboard.hasPrimaryClip())
  }

  companion object {
    const val NAME = "Clipboard"
  }
}
