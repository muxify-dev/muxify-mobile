import React from 'react';
import * as ReactNative from 'react-native';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SettingsProvider, useSettings } from './settings-context';
import { createSettingsStore, type SettingsStore } from './settings-store';
import { chooserListsFor } from './settings';
import { NoticeLayer } from '@/components/notice-layer';
import { noticesOf } from '@/domain/screen-notice';
import { noticeButton, noticeLabels, noticeTexts } from '@/test-support/notice';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));

let mockStore: SettingsStore;
jest.mock('./device-settings', () => ({ deviceSettingsStore: () => mockStore }));

let value: ReturnType<typeof useSettings> | undefined;
let renderer: ReactTestRenderer;
function Probe() { value = useSettings(); return null; }
/** A screen that draws the save's Event, as each settings screen does. */
function Screen() {
  const settings = useSettings();
  React.useEffect(() => { value = settings; });
  return <NoticeLayer notices={noticesOf(settings.saveNotice)}><Text>Settings</Text></NoticeLayer>;
}
beforeEach(() => {
  value = undefined;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => { renderer?.unmount(); }); });

it('keeps two Host edits and a global edit issued before React renders again', async () => {
  let contents = JSON.stringify({});
  mockStore = createSettingsStore({ read: async () => contents, write: async (next) => { contents = next; } });
  await act(async () => { renderer = create(<SettingsProvider><Probe /></SettingsProvider>); });
  const editor = value!;
  await act(async () => {
    editor.rememberHostScreenTab('one', 'sessions');
    editor.rememberHostScreenTab('two', 'board');
    editor.updateChooserLists('one', ['windows', 'sessions']);
    editor.updateChooserLists('two', ['topics']);
    editor.update({ darkTheme: 'dracula' });
  });
  const saved = await mockStore.load();
  expect(saved.hostScreenTabs).toEqual({ one: 'sessions', two: 'board' });
  expect(saved.darkTheme).toBe('dracula');
  expect(chooserListsFor(saved, 'one')).toEqual(['windows', 'sessions']);
  expect(chooserListsFor(saved, 'two')).toEqual(['topics']);
});

it('paints the app and the Surface with the Theme of the phone appearance on System', async () => {
  const scheme = jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('dark');
  let contents = JSON.stringify({ appearance: 'system', lightTheme: 'gruvbox-light', darkTheme: 'gruvbox-dark-hard' });
  mockStore = createSettingsStore({ read: async () => contents, write: async (next) => { contents = next; } });
  await act(async () => { renderer = create(<SettingsProvider><Probe /></SettingsProvider>); });
  expect(value).toMatchObject({ theme: 'gruvbox-dark-hard', appearance: 'dark' });
  expect(value!.terminal.background).toBe('#1d2021');

  scheme.mockReturnValue('light');
  await act(async () => { renderer.update(<SettingsProvider><Probe /></SettingsProvider>); });
  expect(value).toMatchObject({ theme: 'gruvbox-light', appearance: 'light' });
  expect(value!.terminal.background).toBe('#fbf1c7');

  await act(async () => { value!.update({ appearance: 'dark' }); });
  expect(value!.theme).toBe('gruvbox-dark-hard');
  scheme.mockRestore();
});

it('draws the native chrome in the chosen appearance, and hands it back to the phone on System', async () => {
  const setColorScheme = jest.spyOn(ReactNative.Appearance, 'setColorScheme').mockImplementation(() => {});
  let contents = JSON.stringify({ appearance: 'dark' });
  mockStore = createSettingsStore({ read: async () => contents, write: async (next) => { contents = next; } });
  await act(async () => { renderer = create(<SettingsProvider><Probe /></SettingsProvider>); });
  expect(setColorScheme).toHaveBeenLastCalledWith('dark');

  await act(async () => { value!.update({ appearance: 'light' }); });
  expect(setColorScheme).toHaveBeenLastCalledWith('light');

  await act(async () => { value!.update({ appearance: 'system' }); });
  expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
  setColorScheme.mockRestore();
});

it('keeps a failed save as an Event with Try again, which saves the newest settings and ends it', async () => {
  let failing = true;
  const writes: string[] = [];
  mockStore = createSettingsStore({
    read: async () => JSON.stringify({}),
    write: async (next) => {
      if (failing) throw new Error('Disk is full.');
      writes.push(next);
    },
  });
  await act(async () => { renderer = create(<SettingsProvider><Screen /></SettingsProvider>); });
  expect(noticeTexts(renderer)).toEqual([]);

  await act(async () => { value!.update({ darkTheme: 'dracula' }); });
  expect(noticeTexts(renderer)).toEqual(['Could not save settings', 'Disk is full.', 'Try again']);
  expect(noticeLabels(renderer)).toEqual(['Try again', 'Close']);

  await act(async () => { value!.update({ lightTheme: 'gruvbox-light' }); });
  failing = false;
  await act(async () => { noticeButton(renderer, 'Try again')!.props.onPress(); });
  expect(JSON.parse(writes.at(-1)!)).toMatchObject({ darkTheme: 'dracula', lightTheme: 'gruvbox-light' });
  expect(value!.saveNotice).toBeNull();
});
