#include "NativeTextMetrics.h"

#include <cmath>

namespace facebook::react {

// An average glyph is about half as wide as the font is tall.
static constexpr double kAverageGlyphWidth = 0.5;

NativeTextMetrics::NativeTextMetrics(std::shared_ptr<CallInvoker> jsInvoker)
    : NativeTextMetricsCxxSpec(std::move(jsInvoker)) {}

double NativeTextMetrics::measureWidth(jsi::Runtime &rt, std::string text, double fontSize) {
  return static_cast<double>(text.size()) * fontSize * kAverageGlyphWidth;
}

double NativeTextMetrics::lineCount(jsi::Runtime &rt, std::string text, double width, double fontSize) {
  return std::ceil(measureWidth(rt, text, fontSize) / width);
}

} // namespace facebook::react
