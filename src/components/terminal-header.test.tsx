import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { mockStack, toolbarButton, toolbarSide } from '@/test-support/toolbar';

import { HeaderTitleButton, TerminalHeader, type HeaderTitle } from './terminal-header';

jest.mock('expo-router', () => {
  return { Stack: { ...mockStack.Stack, Title: ({ children }: { children: React.ReactNode }) => children } };
});
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));

let renderer: ReactTestRenderer;
const colors = { foreground: '#ffffff', dim: '#888888' };
// A line that only holds the width of the title is not one: nobody sees it.
const unseen = (node: ReactTestInstance | null): boolean => node !== null && (node.props.accessibilityElementsHidden === true || unseen(node.parent));
const lines = () => renderer.root.findAllByType(Text).filter((node) => !unseen(node)).map((node) => node.props.children);

async function mount(title: HeaderTitle, hostName?: string) {
  await act(async () => { renderer = create(<HeaderTitleButton title={title} hostName={hostName} colors={colors} onTitle={() => {}} />); });
}

afterEach(async () => { await act(async () => renderer?.unmount()); });

it("says what tmux verb runs, in place of the Pane's program", async () => {
  await mount({ kind: 'session', session: 'work', program: 'vim', notice: { kind: 'busy', key: 'split', text: 'Splitting the Pane…', since: 0 } });
  expect(lines()).toEqual(['work', 'Splitting the Pane…']);
});

it("shows the Pane's program when no verb runs", async () => {
  await mount({ kind: 'session', session: 'work', program: 'vim' });
  expect(lines()).toEqual(['work', 'vim']);
});

it('starts the second line with the name of the Host', async () => {
  await mount({ kind: 'topic', topic: 'Fix login', program: 'claude', session: 'muxify' }, 'M5');
  expect(lines()).toEqual(['Fix login', 'M5', ' · ', 'claude', ' · ', 'muxify']);
});

it('shows the name of the Host alone when the Pane has no program yet', async () => {
  await mount({ kind: 'session', session: 'work', program: null }, 'M5');
  expect(lines()).toEqual(['work', 'M5']);
});

describe('the view icon', () => {
  async function mountHeader(view: 'chat' | 'terminal' | null, onSwitchView = () => {}) {
    const terminal = { foreground: '#fff', background: '#000', dim: '#888' } as never;
    await act(async () => {
      renderer = create(
        <TerminalHeader title={null} terminal={terminal} chrome={null} onTitle={() => {}} options={[]}
          view={view} onSwitchView={onSwitchView}>{null}</TerminalHeader>,
      );
    });
  }

  it('is left of Options, `>_` named Terminal View in the Chat View, and a speech bubble named Chat View in the Terminal View', async () => {
    await mountHeader('chat');
    const right = renderer.root.find((node) => node.props.placement === 'right' && Array.isArray(node.props.children));
    expect(right.props.children.map((child: React.ReactElement | null) => child && (child.props as { accessibilityLabel?: string }).accessibilityLabel))
      .toEqual(['Terminal View', 'Options']);
    expect(toolbarButton(renderer, 'Terminal View').props.icon).toBe('apple.terminal');

    await act(async () => renderer.unmount());
    await mountHeader('terminal');
    expect(toolbarButton(renderer, 'Chat View').props.icon).toBe('bubble.left');
  });

  it('switches the view when pressed', async () => {
    const pressed = jest.fn();
    await mountHeader('terminal', pressed);
    toolbarButton(renderer, 'Chat View').props.onPress();
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('is not there for a Pane with no Agent', async () => {
    await mountHeader(null);
    expect(() => toolbarSide(renderer, 'right')).toThrow();
    expect(renderer.root.findAll((node) => node.props.accessibilityLabel === 'Options').length).toBeGreaterThan(0);
  });
});

it('says why scrolling stopped without showing a running command', async () => {
  await mount({ kind: 'session', session: 'work', program: 'vim', notice: { kind: 'note', text: 'Older output needs the link' } });
  expect(lines()).toEqual(['work', 'Older output needs the link']);
});

it('keeps the chooser and Cancel as separate taps on the waiting title', async () => {
  const cancel = jest.fn();
  const onTitle = jest.fn();
  const title: HeaderTitle = { kind: 'topic', topic: 'api', session: 'work', program: 'zsh',
    notice: { kind: 'pick', key: '@2', text: 'web-dev', since: 0, cancel } };
  await act(async () => {
    renderer = create(<HeaderTitleButton title={title} hostName="Dev Host" colors={colors} onTitle={onTitle} />);
  });
  const status = renderer.root.findByProps({ testID: 'header-pick' });
  expect(status.props.accessibilityLabel).toBe('web-dev waits · Cancel');
  expect(status.props.style).toContainEqual({ backgroundColor: '#ffd9a0' });
  expect(lines()).not.toContain('zsh');
  expect(lines()).not.toContain('Dev Host');
  expect(lines()).not.toContain('work');
  status.props.onPress();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(onTitle).not.toHaveBeenCalled();
  renderer.root.findByProps({ testID: 'header-title' }).props.onPress();
  expect(onTitle).toHaveBeenCalledTimes(1);
});

it('uses the second title line for a closed Window', async () => {
  await mount({ kind: 'session', session: 'api', program: 'zsh',
    notice: { kind: 'pick-failed', key: 'pick', text: 'logs is closed', at: 2 } });
  expect(lines()).toEqual(['api', 'logs is closed']);
  expect(renderer.root.findByProps({ testID: 'header-pick' }).props.style).toContainEqual({ backgroundColor: '#ffc9c5' });
});

it('names a sub-agent\'s chat with no button when its chat says something', async () => {
  const retry = jest.fn();
  const title: HeaderTitle = { kind: 'thread', name: 'Explore', topic: 'api', session: 'work',
    notice: { kind: 'problem', key: 'chat-read', text: 'Read failed · Try again', at: 0,
      more: { title: 'Read failed', actions: [{ id: 'try-again', label: 'Try again', onPress: retry }] } } };
  await act(async () => { renderer = create(<HeaderTitleButton title={title} colors={colors} testID="thread-title" />); });
  const name = renderer.root.findByProps({ testID: 'thread-title', accessibilityRole: 'header' });
  expect(name.props.disabled).toBe(true);
  expect(name.props.accessibilityLabel).toBeUndefined();
  renderer.root.findByProps({ testID: 'header-doing' }).props.onPress();
  expect(retry).toHaveBeenCalledTimes(1);
});

it('keeps Try now separate from the Session chooser', async () => {
  const onTitle = jest.fn(), retry = jest.fn();
  const title: HeaderTitle = { kind: 'session', session: 'work', program: 'zsh',
    notice: { kind: 'problem', key: 'host', text: 'No answer · Try now', at: 0,
      more: { title: 'No answer', actions: [{ id: 'try-now', label: 'Try now', onPress: retry }] } } };
  await act(async () => { renderer = create(<HeaderTitleButton title={title} colors={colors} onTitle={onTitle} />); });
  const button = renderer.root.findByProps({ testID: 'header-doing' });
  expect(button.props.accessibilityLabel).toBe('No answer · Try now');
  button.props.onPress();
  expect(retry).toHaveBeenCalledTimes(1);
  expect(onTitle).not.toHaveBeenCalled();
  renderer.root.findByProps({ testID: 'header-title' }).props.onPress();
  expect(onTitle).toHaveBeenCalledTimes(1);
});
