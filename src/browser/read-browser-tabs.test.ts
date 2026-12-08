import { createTestClock } from '@/lib/test-clock';
import type { Host } from '@/storage/records';
import { fakeHostServer, hostFailure, storedTabs } from '@/test-support/fake-host-server';

import { browserTabsOn, readBrowserTabs, readTabRestore } from './read-browser-tabs';

/**
 * A Window's Browser Tabs through a fake Host Server: the request the Title
 * Sheet and a Topic Place's restore send, and the Tabs they get back.
 */

let mockServer = fakeHostServer();
let mockSessionsOnly = false;
const mockLog: string[] = [];
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockLog.push(text) }) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }) }),
}));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({
    onServer: (host: unknown, work: never) => mockSessionsOnly
      ? Promise.reject(new Error('Topics are unavailable on Dev Host: the Host Server did not answer.'))
      : mockServer.onServer(host, work),
  }),
}));

/** The Tabs as desktop Muxify stored them: a title only once the page had one. */
const STORED = storedTabs([
  'http://localhost:3000/', 'http://100.101.102.103:8080/', 'http://mac.tail1234.ts.net:3000/', 'https://github.com/', 'http://192.168.1.10:8080/', 'about:blank',
], 1);

beforeEach(() => {
  mockServer = fakeHostServer();
  mockServer.on.browser_tabs = () => STORED;
  mockSessionsOnly = false;
  mockLog.length = 0;
});

describe('the Title Sheet', () => {
  it('asks `browser_tabs` for the Window by its tmux id, and lists every web page, at any address', async () => {
    const read = await readBrowserTabs('host', '@12');

    expect(mockServer.requests).toEqual([{ browser_tabs: { window: '@12' } }]);
    expect(read).toEqual({ kind: 'listed', tabs: STORED.slice(0, 5).map(({ id: _id, ...tab }) => tab) });
  });

  it('lists no Tabs for a Window whose Browser has none', async () => {
    mockServer.on.browser_tabs = () => [];

    expect(await readBrowserTabs('host', '@12')).toEqual({ kind: 'listed', tabs: [] });
  });

  it('fails with what the Host Server said, as for a Window that no longer exists', async () => {
    mockServer.on.browser_tabs = () => { throw hostFailure("no tmux Window or Pane '@12'"); };

    expect(await readBrowserTabs('host', '@12')).toEqual({ kind: 'failed', error: "no tmux Window or Pane '@12'" });
  });

  it('fails in Sessions only, and asks nothing', async () => {
    mockSessionsOnly = true;

    const read = await readBrowserTabs('host', '@12');

    expect(read).toEqual({ kind: 'failed', error: 'Topics are unavailable on Dev Host: the Host Server did not answer.' });
    expect(mockServer.requests).toEqual([]);
  });

  it('logs how long the whole read took, the connect included', async () => {
    const clock = createTestClock(1_000);
    const host = { displayName: 'Dev Host' } as Host;
    const slow = {
      onServer: <T,>(_host: unknown, work: (server: never) => Promise<T>) => {
        clock.advance(1_500);
        return mockServer.onServer(host, work as never) as Promise<T>;
      },
    };

    await browserTabsOn(host, '@12', slow, clock);

    expect(mockLog).toEqual(['Dev Host listed 6 Tab(s) for @12 in 1.5 s: 2 tailnet, 1 public, 2 hostLocal, 1 notWeb']);
  });

  it('fails for a Host that is no longer saved', async () => {
    expect(await readBrowserTabs('gone', '@12')).toEqual({ kind: 'failed', error: 'This Host is no longer saved.' });
    expect(mockServer.requests).toEqual([]);
  });
});

describe("a Topic Place's restore", () => {
  it('shows the Tab when the Host Server still lists it, from the Window the Topic opened on', async () => {
    expect(await readTabRestore('host', '@3', 'https://github.com/')).toEqual({ kind: 'show', unread: null });
    expect(mockServer.requests).toEqual([{ browser_tabs: { window: '@3' } }]);
  });

  it('leaves the Pane on top when the Host Server lists the Tab no more', async () => {
    mockServer.on.browser_tabs = () => [STORED[3]];

    expect(await readTabRestore('host', '@3', 'http://mac.tail1234.ts.net:3000/')).toEqual({ kind: 'gone' });
  });

  it('shows a Tab at a Host-only address, which the Web View loads from the Host', async () => {
    expect(await readTabRestore('host', '@3', 'http://localhost:3000/')).toEqual({ kind: 'show', unread: null });
  });

  it('leaves the Pane on top for a Tab that is not a web page, which the filter leaves out', async () => {
    mockServer.on.browser_tabs = () => STORED.slice(0, 5);

    expect(await readTabRestore('host', '@3', 'about:blank')).toEqual({ kind: 'gone' });
  });

  it('shows the Tab anyway, with the reason, when the read fails', async () => {
    mockSessionsOnly = true;

    expect(await readTabRestore('host', '@3', 'https://github.com/')).toEqual({
      kind: 'show', unread: 'Topics are unavailable on Dev Host: the Host Server did not answer.',
    });
  });

  it('asks nothing with no active Window', async () => {
    expect(await readTabRestore('host', undefined, 'https://github.com/')).toEqual({ kind: 'show', unread: 'no active Window' });
    expect(mockServer.requests).toEqual([]);
  });
});
