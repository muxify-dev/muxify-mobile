import type { ServerConnections } from '@/ssh/host-call';
import type { Host } from '@/storage/records';
import { fakeHostServer, snapshotPush } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';
import { driveAsk } from '@/test-support/run-ask';

import { parseEnvironment, type SessionId } from './environment';
import { createTopic } from './host-writes';
import { placed } from './place-after';
import { sendTmuxOrder } from './tmux-order';

const host = (id: string, more: Partial<Host> = {}): Host => ({ id, displayName: id, address: '10.0.0.1', port: 22, identityId: 'i1', ...more });
const M5 = host('m5');
const received = (lastKey: string) => ({
  snapshot: parseEnvironment(snapshotPush({
    topics: [{ id: 'a', label: 'A', benched: false, sortKey: '1' }, { id: 'b', label: 'B', benched: false, sortKey: lastKey }, { id: 'z', label: 'Z', sortKey: 'zz' }],
    lineKey: 'y',
  })),
  at: 0,
});

let mockServer = fakeHostServer();
let mockHosts: Host[];
let mockSaved: { hostId: string; snapshot: unknown; at: number }[];
let mockReceived: Record<string, unknown>;
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: async () => ({ hosts: mockHosts, listings: mockSaved }) }) }));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({
    onServer: ((host, work) => mockServer.onServer(host, work)) as ServerConnections['onServer'],
    listing: (id: string) => ({ server: mockServer.server.state(), received: mockReceived[id] ?? null, doubt: null }),
  }),
}));

beforeEach(() => {
  mockServer = fakeHostServer();
  mockHosts = [M5, host('hetzner')];
  mockSaved = [];
  mockReceived = { m5: received('5'), hetzner: received('a4K') };
});

const after = async (command: object) => (Object.values(await placed(M5, command as never))[0] as { after?: string }).after;

it('puts the last key above any shown Host\'s Bench line on New Topic, Unbench and Unpin, as the Host Server pins it', async () => {
  const pinned = protocolFrames('26-place-after').slice(2).map((frame) => frame.request.environment.command);
  await expect(Promise.all([{ create: { title: 'Fix login' } }, { unbench_topic: {} }, { unpin: {} }].map((command) => placed(M5, command)))).resolves.toEqual(pinned);
  await expect(placed(M5, { pin: {} })).resolves.toEqual({ pin: {} });
});

it('gives an unbenched Session the key too', async () => {
  await sendTmuxOrder(M5, { kind: 'unbench', session: '$3' as SessionId }, () => {});
  expect(mockServer.writes()).toMatchObject([{ command: { unbench_topic: { after: 'a4K' } }, target: { session: '$3' } }]);
});

it('counts the saved Listing of a Host that has not answered, which Home draws', async () => {
  mockReceived.hetzner = null;
  mockSaved = [{ hostId: 'hetzner', ...received('b') }];
  await expect(after({ unpin: {} })).resolves.toBe('b');
});

it('sends no key with one Host shown, to a Host that would not know it, or longer than the Host takes', async () => {
  mockHosts = [M5, host('hetzner', { hidden: true })];
  await expect(after({ unpin: {} })).resolves.toBeUndefined();

  mockHosts = [M5, host('hetzner')];
  mockReceived.hetzner = received('a'.repeat(65));
  await expect(after({ unpin: {} })).resolves.toBeUndefined();

  mockReceived.hetzner = received('a4K');
  mockServer.become({ kind: 'live', build: 'muxify old', protocol: 2 });
  await expect(after({ unpin: {} })).resolves.toBeUndefined();
});

it('sends a Try again of New Topic with the key of the first send, because it is the same Request', async () => {
  const intent = { current: null };
  mockServer.answer = () => ({ changed: { created: true, topic_id: 'made' } });
  await driveAsk(createTopic('Fix login'), M5, { intent });
  mockReceived.hetzner = received('c');
  await driveAsk(createTopic('Fix login'), M5, { intent });

  const [first, second] = mockServer.writes();
  expect(first).toMatchObject({ command: { create: { title: 'Fix login', after: 'a4K' } } });
  expect(second).toEqual(first);
});
