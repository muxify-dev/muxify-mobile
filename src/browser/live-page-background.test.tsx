import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { act, screen } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';

import { placeOwner } from '@/storage/records';
import { CHROME } from '@/constants/app-theme';

import type { LivePages } from './live-pages';

/** The store that the app's LivePagesProvider made, so the test can open a page in it. */
let mockPages: LivePages | null = null;
jest.mock('./live-pages', () => {
  const actual = jest.requireActual<typeof import('./live-pages')>('./live-pages');
  return {
    ...actual,
    createLivePages: (...args: Parameters<typeof actual.createLivePages>) => {
      mockPages = actual.createLivePages(...args);
      return mockPages;
    },
  };
});

/** The WKWebView as a host element named `WebView`, with the props the app gives it. */
jest.doMock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { WebView: (props: object) => React.createElement('WebView', props) };
});

const URL = 'http://dev.tail0000.ts.net:3000/';
const TOPIC = { id: 'topic-a', label: 'e2e Live Topic A', benched: false };
const SESSION = { id: '$1', name: 'main', topic: TOPIC.id };

it('shows the app background through a page until its first load ends, then draws an opaque background', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const hostId = app.hosts[0]!.id;
  await app.pushSnapshot(snapshotPush({ topics: [TOPIC], sessions: [SESSION] }));
  await app.waitFor('Topic e2e Live Topic A');
  await app.idle(1000);
  await act(() => {
    mockPages!.open({ tab: null, hostId, owner: placeOwner(TOPIC.id, 'main'), url: URL, window: '@1' }, { page: URL, scrollY: 0 });
  });
  await app.idle(100);

  const webView = () => screen.container.queryAll((node) => String(node.type) === 'WebView')[0]!;
  const background = () => StyleSheet.flatten(webView().props.style).backgroundColor;
  // WebKit paints white between a page's commit and its first layout; a
  // transparent web view shows the app's background there instead.
  expect(background()).toBe('transparent');

  await act(() => webView().props.onLoadEnd({ nativeEvent: { url: URL } }));
  expect(background()).toEqual(CHROME.background);
});
