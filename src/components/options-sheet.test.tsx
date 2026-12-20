import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { OptionsItem } from './terminal-header';
import { OptionsSheet } from './options-sheet';

/**
 * The Grip's Options sheet, with SwiftUI's views as named host elements: what
 * a tap on an action and a flip of a toggle do to the sheet. The sheet on the
 * simulator is in `e2e/edge-drawer.sh`.
 */

jest.mock('@expo/ui/swift-ui', () => {
  const react = require('react');
  const view = (name: string) => ({ children, ...props }: { children?: React.ReactNode }) =>
    react.createElement(name, props, children);
  return {
    BottomSheet: view('BottomSheet'), Button: view('Button'), DisclosureGroup: view('DisclosureGroup'), Form: view('Form'),
    Group: view('Group'), Host: view('Host'), HStack: view('HStack'), Section: view('Section'), Spacer: view('Spacer'),
    Text: view('Text'), Toggle: view('Toggle'), VStack: view('VStack'), ZStack: view('ZStack'),
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => {
    const theme = require('@/constants/app-theme');
    return { appearance: 'dark', palette: theme.CHROME, sheetPalette: theme.SHEET_COLOURS };
  },
}));

let renderer: ReactTestRenderer;
const onClose = jest.fn();
const run = jest.fn();
const set = jest.fn();

const ITEMS: OptionsItem[] = [
  { kind: 'action', id: 'zoom', label: 'Zoom Pane', systemImage: 'arrow.up.left.and.arrow.down.right', run },
  { kind: 'toggle', id: 'chat-view', label: 'Chat View', systemImage: 'bubble.left', isOn: false, set },
];

const find = (type: string, label: string): ReactTestInstance =>
  renderer.root.find((node) => String(node.type) === type && node.props.label === label);
const sheet = () => renderer.root.find((node) => String(node.type) === 'BottomSheet');

beforeEach(() => {
  jest.clearAllMocks();
  act(() => {
    renderer = create(<OptionsSheet isPresented items={ITEMS} onClose={onClose} />);
  });
});
afterEach(() => act(() => renderer.unmount()));

it('flips a toggle at once and keeps the sheet open', () => {
  act(() => find('Toggle', 'Chat View').props.onIsOnChange(true));
  expect(set).toHaveBeenCalledWith(true);
  expect(onClose).not.toHaveBeenCalled();
});

it('closes the sheet for an action, and runs it only once the sheet is gone', () => {
  act(() => find('Button', 'Zoom Pane').props.onPress());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(run).not.toHaveBeenCalled();
  act(() => sheet().props.onDismiss());
  expect(run).toHaveBeenCalledTimes(1);
});
