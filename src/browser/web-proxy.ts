/**
 * The phone's side of `modules/web-proxy`: one SOCKS5 proxy for each Host, that
 * the Host's Web View loads its pages through. The proxy tells this module the
 * host and port of each connection, and the answer comes from the Host's
 * Connection (`routeWeb`). See ADR 0062.
 */

import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { appConnections } from '@/tmux/ssh-connection';

import type { RouteAnswer } from './host-routes';

const say = speakingAs(deviceLog(), 'web-proxy');

interface ConnectEvent {
  hostId: string;
  requestId: string;
  host: string;
  port: number;
}

/** The port a Host's proxy listens on now, after it listened again; null when it could not. */
interface PortEvent {
  hostId: string;
  port: number | null;
  before: number | null;
  reason: string;
}

interface WebProxyModule {
  start(hostId: string): Promise<number>;
  stop(hostId: string): void;
  route(requestId: string, answer: { kind: string; port?: number; reason?: string }): void;
  addListener(event: 'onConnect', listener: (event: ConnectEvent) => void): unknown;
  addListener(event: 'onPort', listener: (event: PortEvent) => void): unknown;
}

const native = requireOptionalNativeModule<WebProxyModule>('WebProxy');

/** WebKit takes a proxy for a website data store from iOS 17. Before it, a page loads as it did. */
const proxied = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 17;

type Watcher = (port: number | null) => void;

/** The port of each Host whose proxy listens. A Host that is not here starts its proxy on the next watch. */
const ports = new Map<string, number>();
const starting = new Set<string>();
const watchers = new Map<string, Set<Watcher>>();
let listening = false;

/**
 * Gives `watcher` the loopback port of the Host's proxy, started on the first
 * watch, or null when the phone has none (iOS before 17, or the proxy could
 * not listen). It gives the port again each time it changes: iOS takes back
 * the proxy's socket while the phone is locked, and the proxy then listens
 * again, on another port when the old one is taken.
 */
export function watchWebProxyPort(hostId: string, watcher: Watcher): () => void {
  if (!native || !proxied) {
    watcher(null);
    return () => {};
  }
  if (!listening) {
    listening = true;
    native.addListener('onConnect', (event) => void answer(native, event));
    native.addListener('onPort', changed);
  }
  let own = watchers.get(hostId);
  if (!own) watchers.set(hostId, (own = new Set()));
  own.add(watcher);
  const known = ports.get(hostId);
  if (known !== undefined) watcher(known);
  else if (!starting.has(hostId)) start(native, hostId);
  return () => {
    own.delete(watcher);
  };
}

function start(module: WebProxyModule, hostId: string): void {
  starting.add(hostId);
  void Promise.resolve(module.start(hostId)).then(
    (port) => {
      starting.delete(hostId);
      if (typeof port === 'number') ports.set(hostId, port);
      tell(hostId, typeof port === 'number' ? port : null);
    },
    (error: unknown) => {
      starting.delete(hostId);
      say(`the proxy of ${hostId} could not start: ${error instanceof Error ? error.message : String(error)}`);
      tell(hostId, null);
    },
  );
}

function changed(event: PortEvent): void {
  say(
    event.port === null
      ? `the proxy of ${event.hostId} stopped, it could not listen again: ${event.reason}`
      : `the proxy of ${event.hostId} listens again on ${event.port}${event.port === event.before ? ', its old port' : ''}: ${event.reason}`,
  );
  if (event.port === null) ports.delete(event.hostId);
  else ports.set(event.hostId, event.port);
  if (event.port !== event.before) tell(event.hostId, event.port);
}

function tell(hostId: string, port: number | null): void {
  for (const watcher of [...(watchers.get(hostId) ?? [])]) watcher(port);
}

async function answer(module: WebProxyModule, event: ConnectEvent): Promise<void> {
  const where = `${event.host}:${event.port}`;
  let route: RouteAnswer;
  try {
    route = await appConnections().routeWeb(event.hostId, event.host, event.port);
  } catch (error) {
    route = { kind: 'refuse', reason: error instanceof Error ? error.message : String(error) };
  }
  say(
    route.kind === 'tunnel'
      ? `${where}: through the Host, tunnel on 127.0.0.1:${route.port}`
      : route.kind === 'direct'
        ? `${where}: direct`
        : `${where}: refused, ${route.reason}`,
  );
  module.route(event.requestId, route);
}
