package com.devicetoolkit;

import android.view.WindowManager;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

public class BrightnessModule extends ReactContextBaseJavaModule {
  public BrightnessModule(ReactApplicationContext reactContext) {
    super(reactContext);
  }

  @Override
  public String getName() {
    return "Brightness";
  }

  @ReactMethod
  public void getBrightness(Promise promise) {
    WindowManager.LayoutParams params = getCurrentActivity().getWindow().getAttributes();
    promise.resolve((double) params.screenBrightness);
  }

  @ReactMethod
  public void setBrightness(double level) {
    getCurrentActivity().runOnUiThread(() -> {
      WindowManager.LayoutParams params = getCurrentActivity().getWindow().getAttributes();
      params.screenBrightness = (float) level;
      getCurrentActivity().getWindow().setAttributes(params);
    });
  }
}
