import NativeShareSheet from './NativeShareSheet';

export function share(url: string, title?: string): Promise<boolean> {
  return NativeShareSheet.share(url, title ?? null);
}
