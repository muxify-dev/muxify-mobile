import { connect } from '@osuki-dev/react-native-ssh';

import type { HostStore } from '@/storage/store';
import type { Host } from '@/storage/records';
import { forwardOverTailnet } from '@/tailnet/tailnet';

import { connectToHost } from './connect-host';

jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn(async () => ({})) }));
jest.mock('@/tailnet/tailnet', () => ({ forwardOverTailnet: jest.fn(async () => ({ port: 50123, ip: '100.64.0.7', waitMs: 0, dialMs: 12 })) }));

const store = {
  credentialFor: async () => 'secret',
  load: async () => ({ identities: [{ id: 'i', username: 'me', kind: 'password' }] }),
  fingerprintFor: async () => undefined,
} as unknown as HostStore;

const host: Host = { id: 'h', displayName: 'Mac', address: 'mac.tail1234.ts.net', port: 22, identityId: 'i', colour: 'blue' };

beforeEach(() => jest.clearAllMocks());

test('a Host over Tailscale connects to the port the in-app node forwards', async () => {
  await connectToHost({ ...host, overTailscale: true }, store);
  expect(forwardOverTailnet).toHaveBeenCalledWith('mac.tail1234.ts.net', 22);
  expect(connect).toHaveBeenCalledWith(expect.objectContaining({ host: '127.0.0.1', port: 50123 }));
});

test('any other Host connects to its own address', async () => {
  await connectToHost(host, store);
  expect(forwardOverTailnet).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledWith(expect.objectContaining({ host: 'mac.tail1234.ts.net', port: 22 }));
});
