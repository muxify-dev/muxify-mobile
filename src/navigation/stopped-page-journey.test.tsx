import { mountApp } from '@/test-support/whole-app';
import { act, fireEvent, screen } from 'expo-router/testing-library';

import { coldStartRoute } from '@/browser/place-tab-route';

const inject = jest.fn();
const reload = jest.fn();
jest.doMock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    WebView: React.forwardRef(function MockWebView(props: object, ref) {
      React.useImperativeHandle(ref, () => ({ injectJavaScript: inject, reload }));
      return React.createElement('WebView', { ...props, testID: 'form-page' });
    }),
  };
});

const page = 'https://example.org/form';
const settings = 'https://example.org/settings?from=users#account';
const web = () => screen.getByTestId('form-page', { includeHiddenElements: true });
const fail = () => act(() => {
  web().props.onError({ nativeEvent: { url: page, description: 'No route' } });
  web().props.onLoadEnd({ nativeEvent: { url: page } });
});
async function open() {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    at: ([host]) => {
      const route = coldStartRoute({ hostId: host!.id, session: 'api', topicId: null }, {
        url: page, page, scrollY: 0, window: '@2',
      });
      return `${route.pathname}?${new URLSearchParams(route.params)}`;
    },
  });
  await app.idle(1000);
  return app;
}

it('shows progress above the same document, then offers one reload if iOS stops it', async () => {
  const app = await open();
  const first = web();
  await act(() => first.props.onLoad({ nativeEvent: { url: page } }));
  await act(() => first.props.onLoadStart({ nativeEvent: { url: settings } }));
  await act(() => first.props.onLoadProgress({ nativeEvent: { progress: 0.4 } }));
  expect(screen.getByTestId('page-progress').props.accessibilityValue.now).toBe(40);
  await act(() => first.props.onContentProcessDidTerminate());
  expect(screen.queryByTestId('page-progress')).toBeNull();
  await fireEvent.press(screen.getByText('The page stopped · Reload'));
  await fireEvent.press(screen.getByText('Reloading…'));
  expect(reload).toHaveBeenCalledTimes(1);
  await act(() => first.props.onLoadStart({ nativeEvent: { url: page } }));
  await fail();
  await app.idle(1000);
  expect(screen.getByText('Could not open the page')).toBeTruthy();
  expect(web()).toBe(first);
});
