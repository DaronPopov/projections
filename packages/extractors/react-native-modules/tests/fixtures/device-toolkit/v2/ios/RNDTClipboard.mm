#import "RNDTClipboard.h"
#import <UIKit/UIKit.h>

@implementation RNDTClipboard {
  NSInteger _changeCount;
}

RCT_EXPORT_MODULE(Clipboard)

- (instancetype)init
{
  if (self = [super init]) {
    _changeCount = UIPasteboard.generalPasteboard.changeCount;
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(pasteboardChanged)
                                                 name:UIPasteboardChangedNotification
                                               object:nil];
  }
  return self;
}

- (void)pasteboardChanged
{
  [self emitOnClipboardChanged:UIPasteboard.generalPasteboard.string ?: @""];
}

- (void)getString:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(UIPasteboard.generalPasteboard.string ?: @"");
}

- (void)setString:(NSString *)content
{
  UIPasteboard.generalPasteboard.string = content;
}

- (void)hasStrings:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@(UIPasteboard.generalPasteboard.hasStrings));
}

- (void)getImage:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  UIImage *image = UIPasteboard.generalPasteboard.image;
  resolve(image ? [UIImagePNGRepresentation(image) base64EncodedStringWithOptions:0] : [NSNull null]);
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeClipboardSpecJSI>(params);
}

@end
