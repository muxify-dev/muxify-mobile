/**
 * The port of a Host's proxy as the Web Views see it. iOS takes back the
 * proxy's listening socket while the phone is locked; the native module then
 * listens again and sends `onPort` (see `modules/web-proxy`).
 */

type Listener = (event: Record<string, unknown>) => void;

let mockNative: { start: jest.Mock; stop: jest.Mock; route: jest.Mock; addListener: jest.Mock };
let listeners: Record<string, Listener>;

jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockNative }));
jest.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '27.2' } }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));

/** The module keeps its ports for the whole app, so each test loads it afresh. */
function load(): typeof import('./web-proxy') {
  jest.resetModules();
  listeners = {};
  mockNative = {
    start: jest.fn(async () => 50000),
    stop: jest.fn(),
    route: jest.fn(),
    addListener: jest.fn((event: string, listener: Listener) => {
      listeners[event] = listener;
    }),
  };
  return require('./web-proxy');
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

it('starts the proxy of a Host once and gives every page its port', async () => {
  const { watchWebProxyPort } = load();
  const first: (number | null)[] = [];
  const second: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => first.push(port));
  watchWebProxyPort('host-a', (port) => second.push(port));
  await settle();
  watchWebProxyPort('host-a', (port) => second.push(port));

  expect(mockNative.start).toHaveBeenCalledTimes(1);
  expect(first).toEqual([50000]);
  expect(second).toEqual([50000, 50000]);
});

it('gives the open pages and the new ones the port the proxy listens on again', async () => {
  const { watchWebProxyPort } = load();
  const open: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => open.push(port));
  await settle();

  listeners.onPort!({ hostId: 'host-a', port: 50007, before: 50000, reason: 'refused' });
  const later: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => later.push(port));

  expect(open).toEqual([50000, 50007]);
  expect(later).toEqual([50007]);
  expect(mockNative.start).toHaveBeenCalledTimes(1);
});

it('leaves the pages as they are when the proxy listens again on its old port', async () => {
  const { watchWebProxyPort } = load();
  const open: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => open.push(port));
  await settle();

  listeners.onPort!({ hostId: 'host-a', port: 50000, before: 50000, reason: 'refused' });

  expect(open).toEqual([50000]);
});

it('drops the port of a proxy that could not listen again, and starts it again for the next page', async () => {
  const { watchWebProxyPort } = load();
  const open: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => open.push(port));
  await settle();

  listeners.onPort!({ hostId: 'host-a', port: null, before: 50000, reason: 'no port' });
  mockNative.start.mockResolvedValueOnce(50009);
  const later: (number | null)[] = [];
  watchWebProxyPort('host-a', (port) => later.push(port));
  await settle();

  expect(mockNative.start).toHaveBeenCalledTimes(2);
  expect(later).toEqual([50009]);
  expect(open).toEqual([50000, null, 50009]);
});

it('tells nothing more to a page that stopped watching', async () => {
  const { watchWebProxyPort } = load();
  const open: (number | null)[] = [];
  const stop = watchWebProxyPort('host-a', (port) => open.push(port));
  await settle();
  stop();

  listeners.onPort!({ hostId: 'host-a', port: 50007, before: 50000, reason: 'refused' });

  expect(open).toEqual([50000]);
});
