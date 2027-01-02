import React, { createRef } from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CHROME } from '@/constants/app-theme';
import type { MessageId } from '@/outbox/key-lane';

import { createComposer } from './composer';
import { ComposerPanel } from './composer-panel';
import type { ComposerInputRef } from './native-input';

jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@expo/ui/swift-ui', () => ({ Host: 'Host', Menu: 'Menu', Button: 'Button' }));
jest.mock('@expo/ui/swift-ui/modifiers', () => {
  const modifier = (name: string | symbol) => (value: unknown) => ({ name, value });
  return new Proxy({}, { get: (_, name) => name === 'shapes' ? new Proxy({}, { get: (__, shape) => modifier(shape) }) : modifier(name) });
});
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ assets: [{ uri: 'file:///photo.jpg', fileName: 'photo.jpg' }] })),
}));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./staging', () => ({ stageFile: jest.fn() }));
jest.mock('./native-input', () => {
  const { createElement, forwardRef, useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
  const mockFocus = jest.fn(async () => true);
  const mockPaste = jest.fn(async () => {});
  return {
    mockFocus,
    mockPaste,
    nativePaste: {},
    ComposerInput: forwardRef(function ComposerInput(props: object, ref) {
      useImperativeHandle(ref, () => ({ focus: mockFocus, blur: async () => true, paste: mockPaste }));
      return createElement('ComposerInput', props);
    }),
  };
});
jest.mock('@/voice/device-voice', () => {
  const { createVoiceTyping } = jest.requireActual<typeof import('@/voice/voice-typing')>('@/voice/voice-typing');
  const mockEngine = {
    missingBytes: jest.fn(async () => 0), download: jest.fn(async () => {}), askMicrophone: jest.fn(async () => true),
    start: jest.fn(async () => {}), finish: jest.fn(async () => ({ text: 'run the tests', language: 'en' })),
    rewrite: jest.fn(async () => 'corre las pruebas'), forget: jest.fn(async () => {}),
    onText: () => {}, onLost: () => {}, onDownload: () => {},
  };
  return { mockEngine, voiceTyping: createVoiceTyping(mockEngine), onVoiceLevel: () => () => {} };
});
const { mockFocus, mockPaste } = jest.requireMock<{ mockFocus: jest.Mock; mockPaste: jest.Mock }>('./native-input');

const deliver = jest.fn((_text: string, _id: MessageId) => {});
let composer: ReturnType<typeof createComposer>;
let renderer: ReactTestRenderer;

beforeEach(() => {
  deliver.mockClear();
  mockFocus.mockClear();
  composer = createComposer(() => ({ deliver, upload: async () => '/unused', say: () => {} }));
});

/** The Terminal View's Composer, opened from Options, and the Chat View's docked one, for Pane %1. */
const panel = (over: Partial<React.ComponentProps<typeof ComposerPanel>> = {}) => (
  <ComposerPanel
    composer={composer} paneId="%1" connected held={null} onHeld={() => {}}
    palette={CHROME} appearance="dark" inputRef={createRef<ComposerInputRef>()}
    {...over}
  />
);
const mount = (element: React.ReactElement) => act(async () => { renderer = create(element); });
const sends = () => renderer.root.findAll((node) => node.props.accessibilityLabel === 'Send' && typeof node.props.onPress === 'function');
const send = () => sends()[0]!;
const field = () => renderer.root.findByType('ComposerInput' as never);
const addItem = (label: string) => renderer.root.findAll((node) => (node.type as unknown) === 'Button' && node.props.label === label)[0]!;
const type = (text: string) => act(async () => { field().props.onTextChange({ nativeEvent: { text, eventCount: 1 } }); });
const texts = () => renderer.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
const typed = () => renderer.root.findByType('ComposerInput' as never).props.value.text as string;

it('turns Send off with the reason and keeps the Draft, while the Chat View says an Approval is open', async () => {
  composer.edit('%1', 'run the tests');
  await mount(panel({ docked: true, sendOff: { line: 'Answer the Approval first', toTerminal: null } }));

  expect(send().props.disabled).toBe(true);
  expect(texts()).toContain('Answer the Approval first');
  expect(renderer.root.findAll((node) => node.props.testID === 'composer-to-terminal')).toHaveLength(0);
  expect(typed()).toBe('run the tests');

  await act(async () => { renderer.update(panel({ docked: true, sendOff: null })); });
  expect(send().props.disabled).toBe(false);
  await act(async () => { send().props.onPress(); });
  expect(deliver.mock.calls[0]?.[0]).toBe('run the tests');
});

it('keeps Send off and takes the user to the terminal from the line, when the Approval has no card', async () => {
  composer.edit('%1', 'run the tests');
  const toTerminal = jest.fn();
  await mount(panel({ docked: true, sendOff: { line: 'The Approval is in the terminal · Answer in Terminal', toTerminal } }));

  expect(send().props.disabled).toBe(true);
  expect(texts()).toContain('The Approval is in the terminal · Answer in Terminal');
  await act(async () => { renderer.root.find((node) => node.props.testID === 'composer-to-terminal' && typeof node.props.onPress === 'function').props.onPress(); });
  expect(toTerminal).toHaveBeenCalledTimes(1);
  expect(deliver).not.toHaveBeenCalled();
  expect(typed()).toBe('run the tests');
});

it('shows the same Draft in the Chat View and in the Terminal View', async () => {
  await mount(panel({ docked: true }));
  await act(async () => {
    renderer.root.findByType('ComposerInput' as never).props.onTextChange({ nativeEvent: { text: 'from the chat', eventCount: 1 } });
  });
  await act(async () => { renderer.unmount(); });

  await mount(panel());
  expect(typed()).toBe('from the chat');
});

it('never takes the keyboard by itself, docked or opened from Options', async () => {
  await mount(panel());
  expect(mockFocus).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });

  await mount(panel({ docked: true }));
  expect(mockFocus).not.toHaveBeenCalled();
});

it('asks the screen for the keyboard once its field is on screen, and not again when the field changes size', async () => {
  const onWantsFocusAgain = jest.fn();
  await mount(panel({ docked: true, onWantsFocusAgain }));
  expect(onWantsFocusAgain).not.toHaveBeenCalled();

  await act(async () => { field().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 38 } } }); });
  await act(async () => { field().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 76 } } }); });
  expect(onWantsFocusAgain).toHaveBeenCalledTimes(1);
  expect(mockFocus).not.toHaveBeenCalled();
});

it('leaves the field free at Send, so the keyboard stays and the screen is not asked for it again', async () => {
  composer.edit('%1', 'hello');
  const onWantsFocusAgain = jest.fn();
  await mount(panel({ docked: true, onWantsFocusAgain }));
  await act(async () => { send().props.onPress(); });
  expect(typed()).toBe('');
  expect(field().props.editable).not.toBe(false);

  await act(async () => { composer.settle('%1', deliver.mock.calls[0]![1], { kind: 'delivered' }); });
  expect(onWantsFocusAgain).not.toHaveBeenCalled();
  expect(mockFocus).not.toHaveBeenCalled();
  expect(typed()).toBe('');
});

it('asks the screen for the keyboard again when a picker that covered the field is gone', async () => {
  const { launchImageLibraryAsync } = jest.requireMock<{ launchImageLibraryAsync: jest.Mock }>('expo-image-picker');
  let close: () => void = () => {};
  launchImageLibraryAsync.mockImplementationOnce(() => new Promise((resolve) => { close = () => resolve({ assets: [] }); }));
  const onWantsFocusAgain = jest.fn();
  await mount(panel({ docked: true, onWantsFocusAgain }));

  await act(async () => { addItem('Photos').props.onPress(); });
  expect(onWantsFocusAgain).not.toHaveBeenCalled();

  await act(async () => { close(); });
  expect(onWantsFocusAgain).toHaveBeenCalledTimes(1);
  expect(mockFocus).not.toHaveBeenCalled();
});

it('sends the docked Draft on a hardware ↩, and nothing for an empty or blank one', async () => {
  await mount(panel({ docked: true }));
  expect(field().props.enterSends).toBe(true);

  await act(async () => { field().props.onSubmit(); });
  await type('  \n ');
  await act(async () => { field().props.onSubmit(); });
  expect(deliver).not.toHaveBeenCalled();

  await type('hello');
  await act(async () => { field().props.onSubmit(); });
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls[0]![0]).toContain('hello');
});

it('keeps ↩ a new line in the Terminal View\'s Composer', async () => {
  await mount(panel());
  expect(field().props.enterSends).toBeFalsy();
});

it('draws the Terminal View\'s Composer as the same message bar, which names its Pane and grows to three lines', async () => {
  await mount(panel());

  expect(field().props.placeholder).toBe('Message to Pane %1');
  expect(field().props.maxLines).toBe(3);
  expect(['Photos', 'Files', 'Paste'].map((label) => addItem(label))).toHaveLength(3);
  expect(send().props.disabled).toBe(true);

  await type('make test');
  expect(send().props.disabled).toBe(false);
  await act(async () => { send().props.onPress(); });
  expect(deliver.mock.calls[0]?.[0]).toContain('make test');
});

it('draws the docked Composer as a message bar, with Send off until there is something to send', async () => {
  await mount(panel({ docked: true }));

  expect(texts().join('\n')).not.toContain('%1');
  expect(field().props.placeholder).toBe('Message');
  expect(send().props.disabled).toBe(true);

  await type('hello');
  expect(send().props.disabled).toBe(false);

  await type('  ');
  expect(send().props.disabled).toBe(true);
});

it('turns the round button into Stop while the field holds nothing, and into Send once it does', async () => {
  const onStop = jest.fn();
  const byLabel = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function');
  await mount(panel({ docked: true, stop: { button: 'stop', onStop } }));

  expect(byLabel('Stop')).toHaveLength(1);
  act(() => { byLabel('Stop')[0].props.onPress(); });
  expect(onStop).toHaveBeenCalledTimes(1);

  await type('hello');
  expect(byLabel('Stop')).toHaveLength(0);
  expect(sends()).toHaveLength(1);

  await type('');
  expect(byLabel('Stop')).toHaveLength(1);
});

it('turns Stop off and says in the empty field why it cannot send Esc', async () => {
  await mount(panel({ docked: true, stop: { button: 'needs-link', onStop: jest.fn() } }));
  const label = renderer.root.findAllByType(Text).find((node) => node.props.children === 'Needs the link');
  expect(StyleSheet.flatten(label?.props.style).color).toBe(CHROME.destructive);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Stop' })[0]!.props.disabled).toBe(true);
});

const button = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
const tap = (label: string) => act(async () => { button(label)!.props.onPress(); });

it('has the microphone and one round button beside it in each state of the docked field', async () => {
  const round = () => ['Send', 'Stop', 'Stopping…'].filter((label) => button(label));
  await mount(panel({ docked: true }));
  expect([!!button('Voice typing'), round()]).toEqual([true, ['Send']]);
  for (const state of ['stop', 'stopping', 'needs-link', null] as const) {
    await act(async () => { renderer.update(panel({ docked: true, stop: { button: state, onStop: jest.fn() } })); });
    expect([!!button('Voice typing'), round().length]).toEqual([true, 1]);
  }
});

it('writes speech into the Draft, never sends it, and writes it again in the language that the user taps', async () => {
  await mount(panel({ docked: true }));
  await type('Please');
  await tap('Voice typing');
  expect(button('Send')!.props.disabled).toBe(true);
  await tap('Done');
  expect(composer.draft('%1').text).toBe('Please run the tests');
  expect(button('Heard as English')!.props.accessibilityState.selected).toBe(true);

  await tap('Heard as Spanish');
  expect(composer.draft('%1').text).toBe('Please corre las pruebas');
  expect(deliver).not.toHaveBeenCalled();

  await act(async () => { field().props.onTextChange({ nativeEvent: { text: 'Please!', eventCount: 2 } }); });
  expect(button('Heard as Spanish')).toBeUndefined();
});

it('ends the recording on a hardware ↩ and sends nothing', async () => {
  await mount(panel({ docked: true }));
  await type('Please');
  await tap('Voice typing');
  await act(async () => { field().props.onSubmit(); });
  expect(composer.draft('%1').text).toBe('Please run the tests');
  expect(deliver).not.toHaveBeenCalled();
});

it('keeps ＋ and Stop while it listens, and throws the recording away from the ✕', async () => {
  const onStop = jest.fn();
  await mount(panel({ docked: true, stop: { button: 'stop', onStop } }));
  await tap('Voice typing');
  expect(button('Voice typing')).toBeUndefined();
  expect(renderer.root.findAll((node) => (node.type as unknown) === 'Menu')).toHaveLength(1);
  await tap('Stop');
  expect(onStop).toHaveBeenCalledTimes(1);
  await tap('Cancel recording');
  expect(composer.draft('%1').text).toBe('');
  expect(button('Voice typing')).toBeDefined();
});

it('shows Stopping… off while a Stop request waits, and no Stop when it is not on offer', async () => {
  const byLabel = (label: string) => renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function');
  await mount(panel({ docked: true, stop: { button: 'stopping', onStop: jest.fn() } }));
  expect(byLabel('Stopping…')[0].props.disabled).toBe(true);

  await act(async () => { renderer.update(panel({ docked: true, stop: { button: null, onStop: jest.fn() } })); });
  expect(byLabel('Stop')).toHaveLength(0);
  expect(byLabel('Stopping…')).toHaveLength(0);
});

it('draws Stop and Stopping… in the destructive colour, and Send in the accent', async () => {
  const fill = (label: string) => StyleSheet.flatten(renderer.root.findAll((node) => node.props.accessibilityLabel === label && node.props.style)[0]!.props.style).backgroundColor;
  await mount(panel({ docked: true, stop: { button: 'stop', onStop: jest.fn() } }));
  expect(fill('Stop')).toBe(CHROME.destructive);

  await act(async () => { renderer.update(panel({ docked: true, stop: { button: 'stopping', onStop: jest.fn() } })); });
  expect(fill('Stopping…')).toBe(CHROME.destructive);

  await type('hello');
  expect(fill('Send')).toBe(CHROME.controlAccent);
});

it('passes the keyboard that the user put up or took down in the docked field, and nothing when no screen asks', async () => {
  const onKeyboardUser = jest.fn();
  await mount(panel({ docked: true, onKeyboardUser }));
  act(() => { field().props.onKeyboardUser({ nativeEvent: { focused: true } }); });
  act(() => { field().props.onKeyboardUser({ nativeEvent: { focused: false } }); });
  expect(onKeyboardUser.mock.calls).toEqual([[true], [false]]);

  await act(async () => { renderer.update(panel({ docked: true })); });
  expect(field().props.onKeyboardUser).toBeUndefined();
});

it('adds from the ＋ menu of the docked Composer: Paste into the field, and Photos as Attachments', async () => {
  const { stageFile } = jest.requireMock<{ stageFile: jest.Mock }>('./staging');
  stageFile.mockResolvedValue({ id: 'f1', uri: 'file:///staged/photo.jpg', name: 'photo.jpg', size: 1, image: true, dispose() {} });
  await mount(panel({ docked: true }));

  await act(async () => { addItem('Paste').props.onPress(); });
  expect(mockPaste).toHaveBeenCalledTimes(1);

  await act(async () => { addItem('Photos').props.onPress(); });
  expect(renderer.root.findAll((node) => node.props.accessibilityLabel === 'Preview photo.jpg')).not.toHaveLength(0);
  expect(sends()).toHaveLength(1);
});
