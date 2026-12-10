#pragma once

#include <RNDeviceToolkitSpecJSI.h>

#include <memory>
#include <string>

namespace facebook::react {

class NativeTextMetrics : public NativeTextMetricsCxxSpec<NativeTextMetrics> {
 public:
  explicit NativeTextMetrics(std::shared_ptr<CallInvoker> jsInvoker);

  double measureWidth(jsi::Runtime &rt, std::string text, double fontSize);
  double lineCount(jsi::Runtime &rt, std::string text, double width, double fontSize);
};

} // namespace facebook::react
