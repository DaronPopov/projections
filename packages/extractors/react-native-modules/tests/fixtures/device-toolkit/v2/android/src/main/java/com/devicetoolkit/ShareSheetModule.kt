package com.devicetoolkit

import android.content.Intent
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule

@ReactModule(name = ShareSheetModule.NAME)
class ShareSheetModule(private val reactContext: ReactApplicationContext) : NativeShareSheetSpec(reactContext) {
  override fun getName(): String = NAME

  override fun share(url: String, title: String?, promise: Promise) {
    val intent = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      putExtra(Intent.EXTRA_TEXT, url)
      putExtra(Intent.EXTRA_TITLE, title)
    }
    reactContext.currentActivity?.startActivity(Intent.createChooser(intent, title))
    promise.resolve(true)
  }

  companion object {
    const val NAME = "ShareSheet"
  }
}
