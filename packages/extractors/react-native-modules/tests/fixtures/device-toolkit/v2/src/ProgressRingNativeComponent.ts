import type {CodegenTypes, ColorValue, HostComponent, ViewProps} from 'react-native';
import {codegenNativeComponent, codegenNativeCommands} from 'react-native';
import type * as React from 'react';

type CompleteEvent = Readonly<{
  progress: CodegenTypes.Float;
}>;

export interface NativeProps extends ViewProps {
  progress: CodegenTypes.Float;
  trackColor?: ColorValue;
  indeterminate?: CodegenTypes.WithDefault<boolean, false>;
  thickness?: CodegenTypes.WithDefault<CodegenTypes.Float, 4.0>;
  onComplete?: CodegenTypes.DirectEventHandler<CompleteEvent>;
}

interface NativeCommands {
  reset: (viewRef: React.ElementRef<HostComponent<NativeProps>>) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['reset'],
});

export default codegenNativeComponent<NativeProps>('ProgressRing') as HostComponent<NativeProps>;
