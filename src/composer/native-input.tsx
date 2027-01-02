import type { ColorValue } from 'react-native';
import { requireNativeModule, requireNativeView } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

export interface ComposerInputRef {
  focus(): Promise<boolean>;
  blur(): Promise<boolean>;
  paste(): Promise<void>;
}

export interface ComposerInputProps extends ViewProps {
  ref?: Ref<ComposerInputRef>;
  value: { text: string; eventCount: number };
  editable: boolean;
  dark: boolean;
  textColor: ColorValue;
  tintColor: ColorValue;
  /** Shown while the field is empty. */
  placeholder?: string;
  /** Above 0, onContentHeight reports the height the text needs, up to this many lines. */
  maxLines?: number;
  onContentHeight?(event: NativeSyntheticEvent<{ height: number }>): void;
  /** The side of a button over the field's bottom trailing corner: the text and the scroll indicator keep clear of it. */
  cornerButton?: number;
  /** The width of what sits in that corner, when it is more than one button. */
  cornerWidth?: number;
  /** How many of the text's last characters voice typing can still change: they are grey. */
  softTail?: number;
  onTextChange(event: NativeSyntheticEvent<{ text: string; eventCount: number }>): void;
  /**
   * The user put the keyboard up in this field (a tap) or took it down (the hide
   * key, a drag down). Never for the app's own `focus`, `blur` or the lock of a
   * Send, nor when the field leaves the screen.
   */
  onKeyboardUser?(event: NativeSyntheticEvent<{ focused: boolean }>): void;
  onImagePaste(event: NativeSyntheticEvent<{ id: string }>): void;
  /** ↩ from a hardware keyboard calls onSubmit, and ⇧↩ or ⌥↩ makes a new line. Off, only ⌘↩ calls it. */
  enterSends?: boolean;
  /** ⌘↩ on a hardware keyboard while the field has the keys, and ↩ with enterSends. */
  onSubmit?(): void;
}

export const ComposerInput = requireNativeView('ComposerInput') as ComponentType<ComposerInputProps>;
export const nativePaste = requireNativeModule<{
  preparePaste(id: string): Promise<{ uri: string; name: string }>;
  releasePaste(id: string): Promise<void>;
  addListener(event: 'onLog', listener: (event: { text: string }) => void): unknown;
}>('ComposerInput');

// Which Composer field gets the keys, with lengths and counts only: the native module's lines go to the App Log.
const sayComposer = speakingAs(deviceLog(), 'composer');
nativePaste.addListener('onLog', (event) => sayComposer(event.text));
