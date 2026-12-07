/**
 * Where each request of a Host's Web View goes. The Web View loads every page
 * of a Host through the SOCKS proxy of `modules/web-proxy`, and the proxy asks
 * here for each connection. See ADR 0062.
 *
 * A Host-only address, such as `localhost:5173` or `devbox`, means the Host,
 * so it loads from the Host as its own browser would see it. The phone sends
 * the connection down an SSH `direct-tcpip` channel, so the Host's sshd
 * resolves the name and dials it. A public address needs no Host: it loads
 * from the phone.
 */

import { hostReachability } from './tabs';

/** `host`: through the Host's Connection. `direct`: from the phone. */
export type RouteOf = 'host' | 'direct';

/**
 * The tailnet goes through the Host too: the Mac is on it, the phone may not
 * be, and the page then loads the same way for both.
 */
export function routeOf(host: string): RouteOf {
  const reach = hostReachability(host);
  return reach === 'hostLocal' || reach === 'tailnet' ? 'host' : 'direct';
}

/**
 * What the proxy does with one connection. `tunnel`: to a loopback port of the
 * phone, where an SSH forward carries it to the Host. `direct`: to the host and
 * port the page asked for.
 */
export type RouteAnswer =
  | { kind: 'tunnel'; port: number }
  | { kind: 'direct' }
  | { kind: 'refuse'; reason: string };

export const NOT_CONNECTED: RouteAnswer = { kind: 'refuse', reason: 'the Host is not connected' };

/** A loopback listener on the phone that an SSH channel to one host and port of the Host's network feeds. */
export interface Forward {
  localPort: number;
  close(): Promise<void>;
}

/** Opens a forward on the Host's Connection. `onClosed` is called when the Connection or the forward ends. */
export type OpenForward = (host: string, port: number, onClosed: () => void) => Promise<Forward>;

/**
 * The tunnels of one Connection: one forward for each host and port, shared by
 * every page and request that names it, and gone when the Connection is.
 */
export interface HostRoutes {
  tunnel(host: string, port: number): Promise<RouteAnswer>;
  /** Closes every forward. The Connection ended. */
  closeAll(): Promise<void>;
}

export function createHostRoutes(open: OpenForward): HostRoutes {
  const forwards = new Map<string, Promise<Forward>>();
  let closed = false;
  return {
    async tunnel(host, port) {
      if (closed) return NOT_CONNECTED;
      const key = `${host}:${port}`;
      let forward = forwards.get(key);
      if (!forward) {
        const opening: Promise<Forward> = open(host, port, () => {
          // A forward that closed on its own is opened again by the next request.
          if (forwards.get(key) === opening) forwards.delete(key);
        });
        forwards.set(key, opening);
        forward = opening;
      }
      try {
        return { kind: 'tunnel', port: (await forward).localPort };
      } catch (error) {
        if (forwards.get(key) === forward) forwards.delete(key);
        return { kind: 'refuse', reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async closeAll() {
      closed = true;
      const opening = [...forwards.values()];
      forwards.clear();
      await Promise.all(opening.map((forward) => forward.then((opened) => opened.close(), () => {})));
    },
  };
}

/**
 * Answers one connection of the Web View. `routes` gives the tunnels of the
 * Host's live Connection, or null when it has none: a Host-only address then
 * has no way to load, and the page says so. It is asked only for an address
 * that goes through the Host.
 */
export async function routeRequest(
  routes: () => Promise<HostRoutes | null>,
  host: string,
  port: number,
): Promise<RouteAnswer> {
  if (routeOf(host) === 'direct') return { kind: 'direct' };
  const live = await routes();
  return live ? live.tunnel(host, port) : NOT_CONNECTED;
}
