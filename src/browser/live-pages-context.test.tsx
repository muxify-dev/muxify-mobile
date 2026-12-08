import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { act, screen } from 'expo-router/testing-library';

import { placeOwner } from '@/storage/records';

import type { LivePages } from './live-pages';

/** The store that the app's LivePagesProvider made: a Web View screen opens pages in it, and the harness has no Terminal Screen to reach one. */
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

/**
 * The Live Pages of the whole app, with the WKWebView as a host element named
 * `WebView` (`e2e/live-pages.sh` shows the real one): each Topic's Tab is a
 * page of its own, opened again it is the same page, and a Host Listing
 * without the Topic releases its page. `live-pages.test.ts` has the same
 * rules on the store alone; this has them through the provider, the Listing
 * feed and the Host Server.
 */

const URL = 'http://dev.tail0000.ts.net:3000/';
const TOPIC_A = { id: 'topic-a', label: 'e2e Live Topic A', benched: false };
const TOPIC_B = { id: 'topic-b', label: 'e2e Live Topic B', benched: false };

/**
 * The WKWebView as a host element, which counts its own makes: a page that
 * stays loaded keeps its number, and a page made again gets a new one.
 */
let made = 0;
jest.doMock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { WebView: () => {
    const number = React.useRef(++made).current;
    return React.createElement('WebView', { testID: `web-view-${number}` });
  } };
});
const loaded = () => screen.UNSAFE_root.findAll((node) => String(node.type) === 'WebView').map((node) => node.props.testID as string);

it('gives each Topic its own page of the same Tab, keeps it across a reopen, and releases it when the Host lists no Topic', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const hostId = app.hosts[0]!.id;
  app.hostServer.streams.snapshot = [snapshotPush({ topics: [TOPIC_A, TOPIC_B] })];
  await app.press('Host Dev Host');
  await app.waitFor('Topic e2e Live Topic B');
  await app.idle(1000);

  const open = (topicId: string) => {
    let id = 0;
    act(() => {
      id = mockPages!.open({ hostId, owner: placeOwner(topicId, 'main'), url: URL, window: null }, { page: URL, scrollY: 0 }).id;
    });
    return id;
  };
  const inA = open(TOPIC_A.id);
  const inB = open(TOPIC_B.id);
  await app.idle(100);
  expect(inB).not.toBe(inA);
  const [pageOfA, pageOfB] = loaded();
  expect(loaded()).toHaveLength(2);

  // Topic A opened again, after Topic B: its page, not a new one.
  expect(open(TOPIC_A.id)).toBe(inA);
  await app.idle(100);
  expect(loaded()).toEqual([pageOfA, pageOfB]);

  // Topic B settled on the Mac: its page is released, Topic A keeps its own.
  await app.pushSnapshot(snapshotPush({ topics: [TOPIC_A] }));
  expect(loaded()).toEqual([pageOfA]);
  expect(mockPages!.all().map((page) => page.id)).toEqual([inA]);
});
