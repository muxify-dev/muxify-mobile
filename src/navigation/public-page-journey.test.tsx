import { mountApp } from '@/test-support/whole-app';
import { screen } from 'expo-router/testing-library';

import { coldStartRoute } from '@/browser/place-tab-route';

jest.doMock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    WebView: ({ source }: { source: { uri: string } }) =>
      React.createElement('WebView', { testID: 'public-page', uri: source.uri }),
  };
});

it('shows the public page a link led to while its Session reconnects and after the Host fails', async () => {
  const page = 'https://example.org/guide';
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    unreachable: ['Dev Host'],
    at: ([host]) => {
      const route = coldStartRoute({ hostId: host!.id, session: 'api', topicId: null }, {
        url: 'http://localhost:3000/', page, scrollY: 0, window: '@2',
      });
      return `${route.pathname}?${new URLSearchParams(route.params)}`;
    },
  });
  await app.idle(0);
  expect(app.pathname()).toBe('/web-view');
  expect(screen.queryByTestId('connection-screen')).toBeNull();
  // The native Portal draws this WebView in the screen's PortalHost. Jest keeps it under the hidden provider.
  const livePage = () => screen.getByTestId('public-page', { includeHiddenElements: true });
  const first = livePage();
  expect(first.props.uri).toBe(page);
  await app.idle(10000);
  expect(app.ssh.dialed.length).toBeGreaterThan(0);
  expect(screen.queryByTestId('connection-screen')).toBeNull();
  expect(livePage()).toBe(first);
  await app.back();
  expect(app.pathname()).toBe('/');
});
