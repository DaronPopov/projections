package com.devicetoolkit

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class DeviceToolkitPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      ClipboardModule.NAME -> ClipboardModule(reactContext)
      HapticsModule.NAME -> HapticsModule(reactContext)
      ShareSheetModule.NAME -> ShareSheetModule(reactContext)
      "Brightness" -> BrightnessModule(reactContext)
      else -> null
    }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(ProgressRingManager())

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
      ClipboardModule.NAME to ReactModuleInfo(ClipboardModule.NAME, ClipboardModule.NAME, false, false, false, true),
      HapticsModule.NAME to ReactModuleInfo(HapticsModule.NAME, HapticsModule.NAME, false, false, false, true),
      ShareSheetModule.NAME to ReactModuleInfo(ShareSheetModule.NAME, ShareSheetModule.NAME, false, false, false, true),
      "Brightness" to ReactModuleInfo("Brightness", "BrightnessModule", false, false, false, false),
    )
  }
}
