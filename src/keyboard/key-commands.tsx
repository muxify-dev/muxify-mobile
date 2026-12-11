import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useSettings } from '@/settings/settings-context';
import {
  chordFor,
  KEYBOARD_ACTION_TITLES,
  KEYBOARD_ACTIONS,
  LIST_KEY_CHORDS,
  LIST_KEY_TITLES,
  LIST_KEYS,
  type KeyboardAction,
  type KeyChord,
  type ListKey,
  type RecordedKey,
} from './keyboard-shortcuts';

interface NativeKeyCommand extends KeyChord {
  id: KeyboardAction | ListKey;
  title: string;
  /** False only for a List Key. */
  command: boolean;
}

interface KeyCommandsModule {
  setCommands(commands: NativeKeyCommand[]): void;
  /** Runs the Keyboard Shortcut this chord is, and says whether there was one. */
  perform(chord: KeyChord): boolean;
  addListener(event: 'onCommand', listener: (event: { id: string }) => void): { remove(): void };
  /** Each hardware key's press and release, in an e2e run only: see KeyLog in the module. */
  addListener(event: 'onKeyLog', listener: (event: { text: string }) => void): { remove(): void };
}

const keyCommands = Platform.OS === 'ios'
  ? requireOptionalNativeModule<KeyCommandsModule>('KeyCommands')
  : null;

if (Platform.OS === 'ios' && !keyCommands) {
  throw new Error('KeyCommands is unavailable. Rebuild the iOS app to include the native module.');
}

const say = speakingAs(deviceLog(), 'keyboard');
const sayKey = speakingAs(deviceLog(), 'keys');

export type KeyboardHandlers = Partial<Record<KeyboardAction | ListKey, () => void>>;

const HANDLED_KEYS: readonly (KeyboardAction | ListKey)[] = [...KEYBOARD_ACTIONS, ...LIST_KEYS];

interface Registration {
  current: KeyboardHandlers;
}

interface KeyCommandsContextValue {
  register: (registration: Registration) => () => void;
}

const KeyCommandsContext = createContext<KeyCommandsContextValue | null>(null);

/**
 * Tells the native module each Keyboard Shortcut some mounted screen handles,
 * with the chord the user chose, and runs that screen's handler when the
 * module says one was pressed.
 *
 * The module decides, for a hardware keyboard and for the Key Row alike,
 * whether a chord is a Keyboard Shortcut. Only the handled ones go to it, so
 * a chord nobody handles still reaches the Pane, and holding ⌘ on an iPad
 * lists what works on this screen. When two screens handle one action, the
 * one registered last runs. The List Keys go to it the same way, with no ⌘,
 * for as long as a list handles them.
 */
export function KeyCommandsProvider({ children }: { children: React.ReactNode }) {
  const { settings } = useSettings();
  const registrations = useRef<Registration[]>([]);
  const [revision, setRevision] = useState(0);

  const register = useCallback((registration: Registration) => {
    registrations.current = [...registrations.current, registration];
    setRevision((value) => value + 1);
    return () => {
      registrations.current = registrations.current.filter((each) => each !== registration);
      setRevision((value) => value + 1);
    };
  }, []);

  const run = useCallback((action: KeyboardAction | ListKey) => {
    const handler = registrations.current.findLast((each) => each.current[action])?.current[action];
    say(`keyboard shortcut ${action}${handler ? '' : ' has no handler'}`);
    handler?.();
  }, []);

  useEffect(() => {
    if (!keyCommands) return;
    const subscription = keyCommands.addListener('onCommand', ({ id }) => {
      const action = HANDLED_KEYS.find((each) => each === id);
      if (action !== undefined) run(action);
    });
    const keys = keyCommands.addListener('onKeyLog', ({ text }) => sayKey(text));
    return () => {
      subscription.remove();
      keys.remove();
    };
  }, [run]);

  const shortcuts = settings.keyboardShortcuts;
  useEffect(() => {
    const handled = <K extends KeyboardAction | ListKey>(keys: readonly K[]) =>
      keys.filter((key) => registrations.current.some((each) => each.current[key] !== undefined));
    keyCommands?.setCommands([
      ...handled(KEYBOARD_ACTIONS).map((action) => ({
        id: action,
        title: KEYBOARD_ACTION_TITLES[action],
        command: true,
        ...chordFor(shortcuts, action),
      })),
      ...handled(LIST_KEYS).map((key) => ({ id: key, title: LIST_KEY_TITLES[key], command: false, ...LIST_KEY_CHORDS[key] })),
    ]);
  }, [revision, shortcuts]);

  const value = useMemo(() => ({ register }), [register]);
  return <KeyCommandsContext.Provider value={value}>{children}</KeyCommandsContext.Provider>;
}

function useRegistration(handlers: KeyboardHandlers): [Registration, string] {
  const handlersRef = useRef(handlers);
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });
  // Which actions are handled, so a new handler for the same actions does not
  // register again on every render.
  const actions = HANDLED_KEYS.filter((action) => handlers[action] !== undefined).join(' ');
  return [handlersRef, actions];
}

function useKeyCommands(): KeyCommandsContextValue {
  const value = useContext(KeyCommandsContext);
  if (!value) throw new Error('Keyboard Shortcuts need a KeyCommandsProvider above them');
  return value;
}

/**
 * Runs the Keyboard Shortcut a chord from the Key Row is, the way the same
 * chord on a hardware keyboard runs it. False when no Keyboard Shortcut on
 * this screen has the chord, and the key is for the Pane.
 */
export function performChord(chord: KeyChord): boolean {
  return keyCommands?.perform(chord) ?? false;
}

/** Handles Keyboard Shortcuts for as long as the caller is mounted. */
export function useKeyboardShortcuts(handlers: KeyboardHandlers): void {
  const { register } = useKeyCommands();
  const [registration, actions] = useRegistration(handlers);
  useEffect(() => register(registration), [register, registration, actions]);
}

/**
 * Handles Keyboard Shortcuts while the caller's screen is on top. A screen
 * under Settings stays mounted, and ⌘D there must not split a Pane nobody
 * can see.
 */
export function useScreenKeyboardShortcuts(handlers: KeyboardHandlers): void {
  const { register } = useKeyCommands();
  const [registration, actions] = useRegistration(handlers);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `actions` stands for the handler set.
  useFocusEffect(useCallback(() => register(registration), [register, registration, actions]));
}

interface KeyRecorderProps extends ViewProps {
  /** While true, the next key pressed is recorded and no Keyboard Shortcut runs. */
  active: boolean;
  onRecord: (event: { nativeEvent: RecordedKey }) => void;
  /** Escape was pressed on its own. */
  onCancel: () => void;
}

export const KeyRecorder = (Platform.OS === 'ios'
  ? requireNativeView('KeyCommands', 'KeyRecorderView')
  : () => null) as ComponentType<KeyRecorderProps>;
