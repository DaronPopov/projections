#import "RNDTProgressRingView.h"

#import <react/renderer/components/RNDeviceToolkitSpec/ComponentDescriptors.h>
#import <react/renderer/components/RNDeviceToolkitSpec/EventEmitters.h>
#import <react/renderer/components/RNDeviceToolkitSpec/Props.h>
#import <react/renderer/components/RNDeviceToolkitSpec/RCTComponentViewHelpers.h>

#import "RCTFabricComponentsPlugins.h"

using namespace facebook::react;

@interface RNDTProgressRingView () <RCTProgressRingViewProtocol>
@end

@implementation RNDTProgressRingView {
  CAShapeLayer *_track;
  CAShapeLayer *_ring;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<ProgressRingComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const ProgressRingProps>();
    _props = defaultProps;
    _track = [CAShapeLayer layer];
    _ring = [CAShapeLayer layer];
    [self.layer addSublayer:_track];
    [self.layer addSublayer:_ring];
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps
{
  const auto &newViewProps = *std::static_pointer_cast<ProgressRingProps const>(props);

  _ring.strokeEnd = newViewProps.progress;
  _track.strokeColor = RCTUIColorFromSharedColor(newViewProps.trackColor).CGColor;
  if (newViewProps.indeterminate) {
    [self startSpinning];
  }
  if (newViewProps.progress >= 1.0 && _eventEmitter) {
    std::static_pointer_cast<const ProgressRingEventEmitter>(_eventEmitter)
        ->onComplete(ProgressRingEventEmitter::OnComplete{.progress = newViewProps.progress});
  }

  [super updateProps:props oldProps:oldProps];
}

- (void)startSpinning
{
}

- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args
{
  RCTProgressRingHandleCommand(self, commandName, args);
}

- (void)reset
{
  _ring.strokeEnd = 0;
}

@end

Class<RCTComponentViewProtocol> ProgressRingCls(void)
{
  return RNDTProgressRingView.class;
}
