#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>

@interface RNDTShareSheet : NSObject <RCTBridgeModule>
@end

@implementation RNDTShareSheet

RCT_EXPORT_MODULE(ShareSheet)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_EXPORT_METHOD(share:(NSString *)url
                  title:(NSString *)title
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    UIActivityViewController *sheet =
        [[UIActivityViewController alloc] initWithActivityItems:@[ [NSURL URLWithString:url] ] applicationActivities:nil];
    [RCTPresentedViewController() presentViewController:sheet animated:YES completion:nil];
    resolve(@YES);
  });
}

@end
