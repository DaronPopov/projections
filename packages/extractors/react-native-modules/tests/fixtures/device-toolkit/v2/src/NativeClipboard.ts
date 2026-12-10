import type {TurboModule, CodegenTypes} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface Spec extends TurboModule {
  /** The clipboard's text, or an empty string. */
  getString(): Promise<string>;
  setString(content: string): void;
  hasStrings(): Promise<boolean>;
  /** The clipboard's image as a base64 PNG, or null. */
  getImage(): Promise<string | null>;
  readonly onClipboardChanged: CodegenTypes.EventEmitter<string>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Clipboard');
