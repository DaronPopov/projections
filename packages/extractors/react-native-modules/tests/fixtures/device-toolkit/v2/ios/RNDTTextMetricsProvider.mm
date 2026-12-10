#import "RNDTTextMetricsProvider.h"
#import <ReactCommon/CallInvoker.h>
#import <ReactCommon/TurboModule.h>
#import "NativeTextMetrics.h"

@implementation RNDTTextMetricsProvider

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeTextMetrics>(params.jsInvoker);
}

@end
