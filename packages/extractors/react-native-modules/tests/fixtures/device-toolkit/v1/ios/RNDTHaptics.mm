#import "RNDTHaptics.h"
#import <UIKit/UIKit.h>

using namespace facebook::react;

@implementation RNDTHaptics

RCT_EXPORT_MODULE(Haptics)

- (ModuleConstants<JS::NativeHaptics::Constants>)constantsToExport
{
  return [self getConstants];
}

- (ModuleConstants<JS::NativeHaptics::Constants>)getConstants
{
  return typedConstants<JS::NativeHaptics::Constants>({.supportsHaptics = true});
}

- (void)impact:(NSString *)style
{
  UIImpactFeedbackStyle feedback = [style isEqualToString:@"heavy"] ? UIImpactFeedbackStyleHeavy : UIImpactFeedbackStyleLight;
  [[[UIImpactFeedbackGenerator alloc] initWithStyle:feedback] impactOccurred];
}

- (void)notification:(NSString *)type
{
  [[UINotificationFeedbackGenerator new] notificationOccurred:UINotificationFeedbackTypeSuccess];
}

- (void)selection
{
  [[UISelectionFeedbackGenerator new] selectionChanged];
}

- (std::shared_ptr<TurboModule>)getTurboModule:(const ObjCTurboModule::InitParams &)params
{
  return std::make_shared<NativeHapticsSpecJSI>(params);
}

@end
