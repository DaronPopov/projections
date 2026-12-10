package com.devicetoolkit;

import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.annotation.NonNull;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.module.annotations.ReactModule;
import java.util.HashMap;
import java.util.Map;

@ReactModule(name = HapticsModule.NAME)
public class HapticsModule extends NativeHapticsSpec {
  public static final String NAME = "Haptics";

  private final Vibrator vibrator;

  public HapticsModule(ReactApplicationContext reactContext) {
    super(reactContext);
    vibrator = reactContext.getSystemService(Vibrator.class);
  }

  @Override
  @NonNull
  public String getName() {
    return NAME;
  }

  @Override
  protected Map<String, Object> getTypedExportedConstants() {
    Map<String, Object> constants = new HashMap<>();
    constants.put("supportsHaptics", vibrator != null && vibrator.hasVibrator());
    return constants;
  }

  @Override
  public void impact(String style) {
    vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK));
  }

  @Override
  public void notification(String type) {
    vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK));
  }

  @Override
  public void selection() {
    vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
  }
}
