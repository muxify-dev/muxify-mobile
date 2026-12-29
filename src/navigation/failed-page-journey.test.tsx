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

it('keeps the form, retries the failed link once and shows the retry for at least one second', async () => {
  const app = await open();
  const first = web();
  fail();
  expect(screen.getByText('Could not open the page')).toBeTruthy();
  act(() => first.props.onLoad({ nativeEvent: { url: page } }));
  act(() => first.props.onLoadStart({ nativeEvent: { url: settings } }));
  fail();
  expect(screen.queryByText('Could not open the page')).toBeNull();
  fireEvent.press(screen.getByText('Not opened · Try again'));
  fireEvent.press(screen.getByText('Opening /settings…'));
  expect(inject).toHaveBeenCalledTimes(1);
  expect(inject.mock.calls[0]![0]).toContain(settings);
  expect(reload).not.toHaveBeenCalled();
  act(() => first.props.onLoadStart({ nativeEvent: { url: settings } }));
  fail();
  act(() => jest.advanceTimersByTime(999));
  expect(screen.getByText('Opening /settings…')).toBeTruthy();
  act(() => jest.advanceTimersByTime(1));
  fireEvent.press(screen.getByText('Not opened · Try again'));
  act(() => first.props.onLoad({ nativeEvent: { url: settings } }));
  await app.idle(1000);
  expect(screen.queryByTestId('page-status')).toBeNull();
  expect(web()).toBe(first);
});
