package com.devicetoolkit

import android.content.Intent
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class ShareSheetModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName(): String = "ShareSheet"

  @ReactMethod
  fun share(url: String, title: String?, promise: Promise) {
    val intent = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      putExtra(Intent.EXTRA_TEXT, url)
      putExtra(Intent.EXTRA_TITLE, title)
    }
    reactContext.currentActivity?.startActivity(Intent.createChooser(intent, title))
    promise.resolve(true)
  }
}
