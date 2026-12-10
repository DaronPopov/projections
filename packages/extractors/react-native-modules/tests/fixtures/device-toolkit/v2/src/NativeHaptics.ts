import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export type ImpactStyle = 'light' | 'medium' | 'heavy';

export interface Spec extends TurboModule {
  getConstants(): {
    supportsHaptics: boolean;
  };
  impact(style: ImpactStyle): void;
  notification(type: string): void;
  selection(): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Haptics');
