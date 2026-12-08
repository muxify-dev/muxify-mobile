import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { PickerSheet, type PickerSheetProps } from './picker-sheet';

/**
 * The Panes sheet as the user sees it, with SwiftUI's views as named host
 * elements: what `e2e/pickers.sh` read on the simulator. The Zoom and the
 * tmux half of a pick are in `e2e/pane-swipes.sh`.
 */

jest.mock('@expo/ui/swift-ui', () => {
  const react = require('react');
  const view = (name: string) => ({ children, ...props }: { children?: React.ReactNode }) =>
    react.createElement(name, props, children);
  return {
    BottomSheet: view('BottomSheet'), Button: view('Button'), ContextMenu: view('ContextMenu'), Divider: view('Divider'),
    Group: view('Group'), Host: view('Host'), HStack: view('HStack'), ProgressView: view('ProgressView'),
    Spacer: view('Spacer'), Text: view('Text'), Toggle: view('Toggle'), VStack: view('VStack'), ZStack: view('ZStack'),
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => {
    const theme = require('@/constants/app-theme');
    return { appearance: 'dark', palette: theme.AppPalettes.dark, sheetPalette: theme.sheetPaletteFor('ghostty') };
  },
}));

const ACTIONS = [{ id: 'split-right', label: 'Split →' }, { id: 'split-down', label: 'Split ↓' }];
const card = (id: string, title: string, current = false) => ({ id, title, detail: 'zsh', current, preview: [] });

let renderer: ReactTestRenderer;
const onSelect = jest.fn();
const onAction = jest.fn();
const onChange = jest.fn();

function mount(props: Partial<PickerSheetProps> = {}) {
  act(() => {
    renderer = create(
      <PickerSheet
        title="Panes" isPresented onDismiss={() => {}} loading={false} emptyMessage="No Panes in this Window"
        cards={[card('%1', '~/api', true)]} onSelect={onSelect} actions={ACTIONS} onAction={onAction}
        zoom={{ on: true, onChange }} {...props}
      />,
    );
  });
}

const labelOf = (node: ReactTestInstance): string | undefined => {
  const named = (node.props.modifiers as { name: string; value: string }[] | undefined)?.find((each) => each.name === 'accessibilityLabel');
  return node.props.label ?? named?.value;
};
const button = (label: string) => renderer.root.findAll((node) => String(node.type) === 'Button' && labelOf(node) === label);
const words = () => renderer.root.findAll((node) => String(node.type) === 'Text').map((node) => String(node.props.children));

beforeEach(() => jest.clearAllMocks());
afterEach(() => act(() => renderer.unmount()));

it('offers both Splits and the Zoom switch with one Pane, so there is a way to split', () => {
  mount();
  expect(button('Split →')).toHaveLength(1);
  expect(button('Split ↓')).toHaveLength(1);
  const [zoom] = renderer.root.findAll((node) => String(node.type) === 'Toggle');
  expect(zoom?.props).toMatchObject({ label: 'Zoom', isOn: true });
});

it('runs a Split, and flips the Zoom switch', () => {
  mount();
  act(() => button('Split ↓')[0]!.props.onPress());
  expect(onAction).toHaveBeenCalledWith('split-down');
  const [zoom] = renderer.root.findAll((node) => String(node.type) === 'Toggle');
  act(() => zoom!.props.onIsOnChange(false));
  expect(onChange).toHaveBeenCalledWith(false);
});

it('draws one tile for each Pane, and a tap on a tile picks that Pane', () => {
  mount({ cards: [card('%1', '~/api', true), card('%2', '~/web')] });
  expect(words()).toEqual(expect.arrayContaining(['~/api', '~/web']));
  act(() => button('~/web')[0]!.props.onPress());
  expect(onSelect).toHaveBeenCalledWith('%2');
});

it('closes from its own button, named after the sheet, which the Key Row\'s Panes button is not', () => {
  const onDismiss = jest.fn();
  mount({ onDismiss });
  act(() => button('Close Panes')[0]!.props.onPress());
  expect(onDismiss).toHaveBeenCalled();
});

it('says what it waits for, or why it has nothing: reading, the error, no Pane', () => {
  mount({ loading: true, cards: [] });
  expect(words()).toContain('Reading…');
  act(() => renderer.unmount());
  mount({ error: 'The Host does not answer.', cards: [] });
  expect(words()).toContain('The Host does not answer.');
  act(() => renderer.unmount());
  mount({ cards: [] });
  expect(words()).toContain('No Panes in this Window');
});
