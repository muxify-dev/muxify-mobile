import { requireOptionalNativeModule } from 'expo';

/**
 * The in-app Tailscale node (modules/tailnet): Muxify joins the tailnet by
 * itself, for its own SSH Connections only. It is not a VPN: the rest of the
 * phone, and the Browser Tabs, do not go through it.
 */
export interface TailnetStatus {
  /** tsnet's backend state, or Off before the node has started on this launch. */
  state: 'Off' | 'NoState' | 'NeedsLogin' | 'NeedsMachineAuth' | 'Stopped' | 'Starting' | 'Running';
  /** Where to sign in, while the state is NeedsLogin. */
  authUrl?: string;
  /** This device's MagicDNS name. */
  name?: string;
  loginName?: string;
  tailnet?: string;
  ips?: string[];
  error?: string;
  /** Signed in since the last Sign out, so the node starts at launch. */
  signedInBefore: boolean;
}

interface TailnetModule {
  status(): Promise<TailnetStatus>;
  login(): Promise<void>;
  logout(): Promise<void>;
  forward(host: string, port: number, timeoutMs: number): Promise<TailnetForward>;
  route(ip: string, timeoutMs: number): Promise<TailnetRoute>;
}

/** A forward the node made: the local port, the Host's tailnet IP, and how long each part took. */
export interface TailnetForward {
  port: number;
  ip?: string;
  /** The wait for the node to be Running. */
  waitMs: number;
  /** The dial to the Host after it. */
  dialMs: number;
}

/**
 * The way the node's traffic to a Host goes now, and a disco ping's time on
 * it: the network's round trip alone, with no SSH and no Host load in it.
 * `relay` is a DERP server, named by its region code.
 */
export interface TailnetRoute {
  path: 'direct' | 'peer-relay' | 'relay';
  relay?: string;
  latencyMs: number;
}

const native = requireOptionalNativeModule<TailnetModule>('Tailnet');

/** False where the native node is not built in (Android, tests). */
export const tailnetAvailable = native !== null;

function need(): TailnetModule {
  if (!native) throw new Error('Tailscale in Muxify is only available on iOS.');
  return native;
}

/** Expo wraps a native failure as "Calling the 'x' function has failed → Caused by: …". */
function plain(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(message.split('Caused by: ').pop()?.trim() || message);
}

async function call<T>(run: (module: TailnetModule) => Promise<T>): Promise<T> {
  try {
    return await run(need());
  } catch (error) {
    throw plain(error);
  }
}

export const tailnetStatus = () => call((m) => m.status());
export const tailnetLogin = () => call((m) => m.login());
export const tailnetLogout = () => call((m) => m.logout());

/**
 * Dials host:port over the tailnet and answers a port on 127.0.0.1 that
 * carries one connection to it, with the times of the wait and the dial. Waits for the node to come up first, so the
 * first Connection after launch can take a few seconds.
 */
export const forwardOverTailnet = (host: string, port: number) =>
  call((m) => m.forward(host, port, 20_000));

/** Pings a Host's tailnet IP, after its Connection is open, so the ping does not slow the connect. */
export const tailnetRoute = (ip: string) => call((m) => m.route(ip, 5_000));
