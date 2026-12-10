import {NativeModules, Platform} from 'react-native';

const {ShareSheet} = NativeModules;

export function share(url: string, title?: string): Promise<boolean> {
  if (!ShareSheet) {
    throw new Error(`react-native-device-toolkit: ShareSheet isn't linked on ${Platform.OS}`);
  }
  return ShareSheet.share(url, title ?? null);
}
