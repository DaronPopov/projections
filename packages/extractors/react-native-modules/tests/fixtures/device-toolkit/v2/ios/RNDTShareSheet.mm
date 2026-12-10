#import "RNDTShareSheet.h"
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>

@implementation RNDTShareSheet

RCT_EXPORT_MODULE(ShareSheet)

- (void)share:(NSString *)url
        title:(NSString *_Nullable)title
      resolve:(RCTPromiseResolveBlock)resolve
       reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    UIActivityViewController *sheet =
        [[UIActivityViewController alloc] initWithActivityItems:@[ [NSURL URLWithString:url] ] applicationActivities:nil];
    [RCTPresentedViewController() presentViewController:sheet animated:YES completion:nil];
    resolve(@YES);
  });
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeShareSheetSpecJSI>(params);
}

@end
