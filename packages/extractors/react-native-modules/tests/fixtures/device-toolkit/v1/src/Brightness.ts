import {NativeModules} from 'react-native';

export const getBrightness = (): Promise<number> => NativeModules.Brightness.getBrightness();
export const setBrightness = (level: number): void => NativeModules.Brightness.setBrightness(level);
