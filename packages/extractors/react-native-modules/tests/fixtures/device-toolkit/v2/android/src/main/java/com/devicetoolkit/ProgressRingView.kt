package com.devicetoolkit

import android.content.Context
import android.view.View

class ProgressRingView(context: Context) : View(context) {
  var progress = 0f
  var trackColor: Int? = null
  var indeterminate = false
  var thickness = 4f
}
