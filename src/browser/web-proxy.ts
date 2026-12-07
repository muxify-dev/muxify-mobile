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

interface WebProxyModule {
  start(hostId: string): Promise<number>;
  stop(hostId: string): void;
  route(requestId: string, answer: { kind: string; port?: number; reason?: string }): void;
  addListener(event: 'onConnect', listener: (event: ConnectEvent) => void): unknown;
}

const native = requireOptionalNativeModule<WebProxyModule>('WebProxy');

/** WebKit takes a proxy for a website data store from iOS 17. Before it, a page loads as it did. */
const proxied = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 17;

const ports = new Map<string, Promise<number | null>>();
let listening = false;

/**
 * The loopback port of the Host's proxy, started on the first ask, or null
 * when the phone has none (iOS before 17, or the proxy could not listen).
 */
export function webProxyPort(hostId: string): Promise<number | null> {
  if (!native || !proxied) return Promise.resolve(null);
  if (!listening) {
    listening = true;
    native.addListener('onConnect', (event) => void answer(native, event));
  }
  let port = ports.get(hostId);
  if (!port) {
    port = Promise.resolve(native.start(hostId)).then(
      (started) => (typeof started === 'number' ? started : null),
      (error) => {
        say(`the proxy of ${hostId} could not start: ${error instanceof Error ? error.message : String(error)}`);
        ports.delete(hostId);
        return null;
      },
    );
    ports.set(hostId, port);
  }
  return port;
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
