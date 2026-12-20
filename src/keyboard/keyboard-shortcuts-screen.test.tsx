import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import KeyboardShortcutsScreen from '@/app/keyboard-shortcuts';

/** Settings › Keyboard Shortcuts, with SwiftUI's views as named host elements. */

jest.mock('@expo/ui/swift-ui', () => {
  const react = require('react');
  const view = (name: string) => ({ children, ...props }: { children?: React.ReactNode }) =>
    react.createElement(name, props, children);
  return { Button: view('Button'), LabeledContent: view('LabeledContent'), Section: view('Section'), Text: view('Text') };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: null }));
jest.mock('@/components/settings-page', () => ({ SettingsPage: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
jest.mock('@/keyboard/key-commands', () => ({
  KeyRecorder: (props: object) => require('react').createElement('KeyRecorder', props),
}));
const mockUpdate = jest.fn();
let mockShortcuts: object | undefined;
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({
    settings: { keyboardShortcuts: mockShortcuts },
    update: mockUpdate,
    palette: require('@/constants/app-theme').CHROME,
  }),
}));

let renderer: ReactTestRenderer;
const mount = () => act(async () => { renderer = create(<KeyboardShortcutsScreen />); });
const labelOf = (node: ReactTestInstance) =>
  (node.props.modifiers as ({ name: string; value: unknown } | null)[] | undefined)
    ?.find((each) => each?.name === 'accessibilityLabel')?.value;
const button = (label: string) => renderer.root.findAll((node) => node.type === ('Button' as never) && labelOf(node) === label)[0]!;
const footer = () => renderer.root.findAllByType('Section' as never)[0]!.props.footer.props.children as string;
const record = (key: object) => act(async () => {
  renderer.root.findByType('KeyRecorder' as never).props.onRecord({ nativeEvent: { shift: false, option: false, control: false, ...key } });
});
/** What the first Section draws, in order: each row's label, and each Text that is a row of its own. */
const inButton = (node: ReactTestInstance): boolean =>
  node.parent !== null && (node.parent.type === ('Button' as never) || inButton(node.parent));
const rows = () => renderer.root.findAllByType('Section' as never)[0]!
  .findAll((node) => node.type === ('Button' as never) || (node.type === ('Text' as never) && !inButton(node)))
  .map((node) => (node.type === ('Text' as never) ? `text: ${node.props.children}` : (labelOf(node) as string)));
afterEach(async () => { await act(async () => renderer?.unmount()); mockUpdate.mockClear(); mockShortcuts = undefined; });

it('shows each Keyboard Shortcut as a label with its keys, and the fixed list keys too', async () => {
  await mount();
  const split = button('Split right, ⌘D').findByType('LabeledContent' as never);
  expect(split.props.label).toBe('Split right');
  expect(split.findByType('Text' as never).props.children).toBe('⌘D');
  expect(renderer.root.findAllByType('LabeledContent' as never).length).toBeGreaterThan(20);
});

it('shows why a key is refused in red under the row it is for, not in the footer', async () => {
  await mount();
  await act(async () => button('Split right, ⌘D').props.onPress());
  await record({ key: ',', command: true });

  const at = rows().indexOf('Split right, Press keys…');
  expect(rows()[at + 1]).toBe('text: ⌘, is Open Settings.');
  expect(rows().filter((row) => row?.startsWith('text:'))).toHaveLength(1);
  expect(footer()).toBe('Press the keys for Split right. Escape cancels.');

  await record({ key: 'e', command: false });
  expect(rows()[at + 1]).toBe('text: A Keyboard Shortcut needs ⌘. Without it, the key would not reach the Pane.');

  await record({ key: 'e', command: true });
  expect(mockUpdate).toHaveBeenCalledWith({ keyboardShortcuts: { 'split-right': { key: 'e', shift: false, option: false, control: false } } });
  expect(rows().some((row) => row?.startsWith('text:'))).toBe(false);
});

it('asks before Restore defaults drops the recorded keys', async () => {
  mockShortcuts = { 'split-right': { key: 'e', shift: false, option: false, control: false } };
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await mount();
  const restore = renderer.root.findAll((node) => node.type === ('Button' as never) && node.props.label === 'Restore defaults')[0]!;
  expect(restore.props.role).toBe('destructive');
  await act(async () => restore.props.onPress());
  expect(mockUpdate).not.toHaveBeenCalled();
  const buttons = alert.mock.calls[0]![2] as AlertButton[];
  await act(async () => buttons.find((each) => each.text === 'Restore')!.onPress!());
  expect(mockUpdate).toHaveBeenCalledWith({ keyboardShortcuts: undefined });
  alert.mockRestore();
});
