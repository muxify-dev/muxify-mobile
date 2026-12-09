import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

import { openThreadPhoneTab, threadRoute } from './chat-thread-route';

/**
 * A tap on a web link in a thread's chat, from the stack the user is in:
 * Home, the Host Screen, the Terminal Screen and a thread, or a thread of a
 * thread. It must end as the same tap in the Terminal View does: the Web View
 * over the Host Screen, so that Back goes to the Host Screen.
 */

const thread = { id: 'agent-1', kind: 'claude', title: 'Find the flaky test' };

async function pushThreads(hostId: string, depth: number) {
  await act(async () => router.push({ pathname: '/hosts/[id]', params: { id: hostId } }));
  await act(async () => router.push({ pathname: '/terminal', params: { hostId, session: '0' } }));
  for (let i = 0; i < depth; i += 1) {
    await act(async () => router.push(threadRoute({ hostId, thread: { ...thread, id: `agent-${i}` }, parent: 'conv-1', pane: '%1', title: null, window: '@3' })));
  }
}

it('opens the Phone Tab over the Host Screen from a thread, and from a thread of a thread, and Back goes to the Host Screen', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const [host] = app.hosts;
  for (const depth of [1, 2]) {
    await pushThreads(host!.id, depth);
    expect(app.pathname()).toBe('/chat-thread');

    await act(async () => openThreadPhoneTab(router, { hostId: host!.id, window: '@3', url: 'http://localhost:5173' }));
    await app.idle(0);
    expect(app.pathname()).toBe('/web-view');

    await app.back();
    expect(app.pathname()).toBe(`/hosts/${host!.id}`);
    await app.back();
    expect(app.pathname()).toBe('/');
  }
});
