#import <React/RCTBridgeModule.h>

// The module is written in Swift (Brightness.swift); these declarations expose it to the bridge.
@interface RCT_EXTERN_MODULE(Brightness, NSObject)

RCT_EXTERN_METHOD(getBrightness:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(setBrightness:(double)level)

@end
