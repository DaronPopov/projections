package com.devicetoolkit

import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.ProgressRingManagerDelegate
import com.facebook.react.viewmanagers.ProgressRingManagerInterface

@ReactModule(name = ProgressRingManager.NAME)
class ProgressRingManager : SimpleViewManager<ProgressRingView>(), ProgressRingManagerInterface<ProgressRingView> {
  private val delegate: ViewManagerDelegate<ProgressRingView> = ProgressRingManagerDelegate(this)

  override fun getDelegate(): ViewManagerDelegate<ProgressRingView> = delegate

  override fun getName(): String = NAME

  override fun createViewInstance(context: ThemedReactContext): ProgressRingView = ProgressRingView(context)

  @ReactProp(name = "progress")
  override fun setProgress(view: ProgressRingView, value: Float) {
    view.progress = value
  }

  @ReactProp(name = "trackColor", customType = "Color")
  override fun setTrackColor(view: ProgressRingView, value: Int?) {
    view.trackColor = value
  }

  @ReactProp(name = "indeterminate")
  override fun setIndeterminate(view: ProgressRingView, value: Boolean) {
    view.indeterminate = value
  }

  @ReactProp(name = "thickness", defaultFloat = 4f)
  override fun setThickness(view: ProgressRingView, value: Float) {
    view.thickness = value
  }

  override fun reset(view: ProgressRingView) {
    view.progress = 0f
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> =
    mapOf("topComplete" to mapOf("registrationName" to "onComplete"))

  companion object {
    const val NAME = "ProgressRing"
  }
}
