import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { act, screen } from 'expo-router/testing-library';

import { placeOwner } from '@/storage/records';

import type { LivePages } from './live-pages';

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

/** The Host's proxy port, which the test changes as the native module would. */
const mockProxy = { watchers: new Set<(port: number | null) => void>() };
jest.mock('./web-proxy', () => ({
  watchWebProxyPort: (_hostId: string, watcher: (port: number | null) => void) => {
    mockProxy.watchers.add(watcher);
    watcher(null);
    return () => mockProxy.watchers.delete(watcher);
  },
}));

/** The WKWebView as a host element with the address and proxy port it was made with. */
let made = 0;
jest.doMock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    WebView: (props: { source: { uri: string }; proxy?: { id: string; port: number }; onNavigationStateChange: unknown }) => {
      const number = React.useRef(++made).current;
      return React.createElement('WebView', {
        testID: `web-view-${number}`,
        uri: props.source.uri,
        proxyPort: props.proxy?.port,
        dataStore: props.proxy?.id,
        onNavigationStateChange: props.onNavigationStateChange,
      });
    },
  };
});
const webViews = () => screen.container.queryAll((node) => String(node.type) === 'WebView');
const shown = () => webViews().map((node) => ({
  id: node.props.testID as string,
  uri: node.props.uri as string,
  port: node.props.proxyPort as number | undefined,
}));

const URL = 'https://github.com/muxify-dev/muxify-mobile/';
const TOPIC = { id: 'topic-a', label: 'e2e Proxy Topic', benched: false };

it("keeps the Host's data store and page while the proxy starts and changes port", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const hostId = app.hosts[0]!.id;
  await app.pushSnapshot(snapshotPush({ topics: [TOPIC] }));
  await app.waitFor('Topic e2e Proxy Topic');
  await app.idle(1000);

  await act(() => {
    mockPages!.open({ tab: null, hostId, owner: placeOwner(TOPIC.id, 'main'), url: URL, window: '@1' }, { page: URL, scrollY: 0 });
  });
  await app.idle(100);
  const [initial] = shown();
  expect(webViews()[0]!.props.dataStore).toBe(hostId);
  expect(initial).toMatchObject({ uri: URL, port: 0 });
  await act(() => {
    for (const watcher of [...mockProxy.watchers]) watcher(50000);
  });
  await app.idle(100);
  const [before] = shown();
  expect(before).toEqual({ ...initial, port: 50000 });

  // A link followed: the same page.
  const followed = `${URL}pulls`;
  await act(() => webViews()[0]!.props.onNavigationStateChange({ title: 'Pulls', loading: false, url: followed }));
  await app.idle(100);
  expect(shown()).toEqual([before]);

  await act(() => {
    for (const watcher of [...mockProxy.watchers]) watcher(null);
  });
  await app.idle(100);
  expect(shown()).toEqual([before]);

  await act(() => {
    for (const watcher of [...mockProxy.watchers]) watcher(50007);
  });
  await app.idle(100);
  const [after] = shown();
  expect(shown()).toHaveLength(1);
  expect(after!.id).toBe(before!.id);
  expect(after).toMatchObject({ uri: URL, port: 50007 });
});
