import { useEffect } from 'react';
import { Linking, Share } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mockStack, toolbarMenuActions } from '@/test-support/toolbar';
import { useRaisedNotices } from '@/hooks/use-raised-notices';

import { pageOptionsMenu } from './page-options-menu';

jest.mock('expo-router', () => ({ Stack: mockStack.Stack }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
const copied: string[] = [];
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => { copied.push(text); return Promise.resolve(true); } }));

const openSettings = jest.fn();
let renderer: ReactTestRenderer;
let seen: ReturnType<typeof useRaisedNotices>['notices'] = [];
afterEach(async () => { await act(async () => renderer?.unmount()); });
beforeEach(() => { copied.length = 0; seen = []; openSettings.mockClear(); });

function Menu({ url }: { url: string }) {
  const { raise, notices } = useRaisedNotices('web-view');
  useEffect(() => { seen = notices; }, [notices]);
  return pageOptionsMenu({ url, raise, openSettings });
}
const mount = (url: string) => act(async () => { renderer = create(<Menu url={url} />); });
const action = (words: string) => toolbarMenuActions(renderer).get(words)!;

it('is a toolbar Menu item itself, which Stack.Toolbar keeps, and not a wrapper that it drops', () => {
  const raise = { tell: () => {}, fail: () => {} };
  expect(pageOptionsMenu({ url: 'https://github.com', raise, openSettings }).type).toBe(mockStack.Stack.Toolbar.Menu);
});

it('copies the link of the page and tells it as a Note', async () => {
  await mount('https://github.com/muxify-dev/muxify/pull/171');
  await act(async () => action('Copy Link').props.onPress());
  expect(copied).toEqual(['https://github.com/muxify-dev/muxify/pull/171']);
  expect(seen).toEqual([expect.objectContaining({ kind: 'note', title: 'Link copied' })]);
});

it('shares the link and opens it in Safari', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue();
  await mount('https://github.com/a');
  await act(async () => action('Share…').props.onPress());
  await act(async () => action('Open in Safari').props.onPress());
  expect(share).toHaveBeenCalledWith({ url: 'https://github.com/a' });
  expect(open).toHaveBeenCalledWith('https://github.com/a');
});

it('has Open in Safari off for a Host-only address, and on for a public one', async () => {
  await mount('http://localhost:5173');
  expect(action('Open in Safari').props.disabled).toBe(true);
  expect(action('Copy Link').props.disabled).toBeUndefined();
  await act(async () => renderer.update(<Menu url="https://github.com" />));
  expect(action('Open in Safari').props.disabled).toBe(false);
});

it('ends with Settings, as every ⋯ menu does', async () => {
  await mount('https://github.com');
  expect([...toolbarMenuActions(renderer).keys()]).toEqual(['Copy Link', 'Share…', 'Open in Safari', 'Settings']);
  await act(async () => action('Settings').props.onPress());
  expect(openSettings).toHaveBeenCalledTimes(1);
});
