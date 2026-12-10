import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface Spec extends TurboModule {
  share(url: string, title: string | null): Promise<boolean>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('ShareSheet');
