import { createHostRoutes, routeRequest, type HostRoutes, type OpenForward, type RouteAnswer } from '@/browser/host-routes';
import { silentLog, speakingAs, type Log } from '@/diagnostics/log';
import { seconds } from '@/diagnostics/measure';
import { systemClock, type Clock, type Timer } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { connectSummary, type ConnectPart } from '@/ssh/connect-summary';
import { HostProblem } from '@/ssh/failures';
import { attachmentUpload } from '@/ssh/host-upload';
import type { KeyVerdict } from '@/ssh/host-key';
import { followListing, type ListingFeed, type LiveListing } from '@/ssh/host-listing-feed';
import { createHostServer, STOP_WINDOW_MS, type HostServer, type HostServerOptions, type OpenServerChannel } from '@/ssh/host-server';
import type { Host } from '@/storage/records';
import type { HostStore } from '@/storage/store';
import type { TailnetRoute } from '@/tailnet/tailnet';
import type { ConnectStep, HostConnection, LifecyclePhase, OpenConnection } from '@/tmux/attach';
import { shellQuote } from '@/tmux/commands';
import { reasonForConnectFailure, type DisconnectReason } from '@/tmux/disconnect-reason';
import type { TmuxTransport } from '@/tmux/transport';
import {
  installHostCli,
  type HostCliInstall,
  type HostCliState,
  type OpenCommandChannel,
} from '@/topics/host-cli-install';
import { sessionNamesHad, windowIdsHad } from '@/topics/environment';
import { topicsUnavailable } from '@/topics/host-topics';
import { createMuxifyPath, type MuxifyPath } from '@/topics/muxify-path';
import { WriteOutcomeUnknown } from '@/topics/request';

/** How long a Connection with no Attach stays open after its last screen read. */
export const IDLE_MS = 60_000;
/** How long one screen exec may take before its Connection is suspect. */
export const EXEC_DEADLINE_MS = 8_000;

/** How the Log names each connect step a dial reports. */
const STEP_WORDS: Record<ConnectStep, string> = {
  connecting: 'connecting',
  'checking-host-key': 'checking the Host key',
  'signing-in': 'signing in',
  attaching: 'attaching',
};

/** A new SSH Connection to a Host, as the registry needs it. */
export interface Dialed {
  transport: TmuxTransport;
  upload?: HostConnection['upload'];
  /** Opens a non-PTY channel for one command, outside the screen exec and its deadline. */
  openChannel?: OpenCommandChannel;
  /** Opens a non-PTY channel whose stderr stays apart from its stdout: the Host Server's. */
  openServerChannel?: OpenServerChannel;
  /** Opens an SSH `direct-tcpip` forward to a host and port of the Host's network, for its Web View. */
  openForward?: OpenForward;
  fingerprint: string;
  verdict: KeyVerdict;
  /** The in-app Tailscale part of the dial, for a Host reached over Tailscale. */
  tailscale?: TailscaleLeg;
  isConnected(): boolean;
  disconnect(): Promise<void>;
}

/** How long the in-app Tailscale node took before SSH could start, and the way to ask its path. */
export interface TailscaleLeg {
  /** The wait for the node to be Running. */
  waitMs: number;
  /** The dial to the Host over the tailnet. */
  dialMs: number;
  /** The path to the Host now and the network's round trip on it. Asked after the connect, so it does not slow it. */
  route?: () => Promise<TailnetRoute>;
}

/**
 * Opens a new SSH Connection. `dropped` is called when the library finds the
 * Connection dead, which its keepalive does when the Host stops answering.
 * `progress` hears each SSH step as it starts.
 */
export type Dial = (host: Host, dropped: () => void, progress?: (step: ConnectStep) => void) => Promise<Dialed>;

/**
 * What a screen does with a Connection's commands: tmux's own, as Sessions
 * only and the Session form read and write them. Topics go on the Host Server.
 */
export type ScreenUse<T> = (transport: TmuxTransport) => Promise<T>;

export interface ScreenOptions {
  /** The first dial that still has no answer. A screen that joins a retry gets the original time. */
  onWaiting?: (since: number) => void;
  /**
   * Asked before the Connection is used, with the verdict of its Host key.
   * A changed key needs an explicit yes. Refusal leaves a live Attach in place.
   */
  onHostKey?: (verdict: KeyVerdict, fingerprint: string) => boolean;
  /**
   * Hears each step of the dial this call starts. A call that finds a live
   * Connection reports nothing, and one that waits on a dial another call
   * started reports nothing either: only the call that dials hears it.
   */
  progress?: (step: ConnectStep) => void;
}

export interface HostConnections {
  /** The Attach's way to a Connection: the seam it already takes. */
  openConnection: OpenConnection;
  /**
   * A screen's read. When the Connection fails it, the read is sent one more
   * time, on a Connection that works.
   */
  read<T>(host: Host, use: ScreenUse<T>, options?: ScreenOptions): Promise<T>;
  /**
   * A screen's write. When it goes out and no answer comes back, it fails with
   * `WriteOutcomeUnknown`: it may have reached the Host, so it is not sent
   * again. A failure with another error means that nothing reached the Host.
   */
  write<T>(host: Host, use: ScreenUse<T>, options?: ScreenOptions): Promise<T>;
  /** React Native's app-state, forwarded as a fact. */
  lifecycleChanged(phase: LifecyclePhase): void;
  /** Hears each phase that `lifecycleChanged` gets. Answers the way to stop hearing. */
  subscribeLifecycle(listener: (phase: LifecyclePhase) => void): () => void;
  /**
   * The Host CLI install of the Host's latest Connection: not started, running,
   * or what it answered. The answer stays after its Connection closes, until a
   * new Connection installs again.
   */
  hostCli(hostId: string): HostCliState;
  /** Hears every change of a Host's install. Answers the way to stop hearing. */
  subscribeHostCli(listener: (hostId: string, state: HostCliState) => void): () => void;
  /**
   * Where one connection of the Host's Web View goes: through a tunnel of the
   * Host's open Connection, direct, or nowhere. See `src/browser/host-routes.ts`.
   */
  routeWeb(hostId: string, host: string, port: number): Promise<RouteAnswer>;
  /** The Host Server of the Host's open Connection, or null when none runs. */
  hostServer(hostId: string): HostServer | null;
  /**
   * Runs `work` on the Host Server of the Host's Connection, opening one when
   * none is open, and holds the Connection while it runs. A Host Server that
   * starts again on the Connection takes the requests that wait for it. With
   * no Host Server, as in Sessions only, it fails with the reason before `work`
   * runs, so nothing reached the Host.
   */
  onServer<T>(host: Host, work: (server: HostServer) => Promise<T>, options?: ScreenOptions): Promise<T>;
  /**
   * What the Host Server of the Host's latest Connection says: where it
   * stands, and the latest Listing it pushed. It stays after its Connection
   * closes, with the server `closed`, until a new Connection starts one. Null
   * before the Host has had a Host Server.
   */
  listing(hostId: string): LiveListing | null;
  /** Hears every change of a Host's `listing`. Answers the way to stop hearing. */
  subscribeListing(listener: (hostId: string) => void): () => void;
  /**
   * A screen that shows the Host holds its Connection, opening one when none
   * is open, until it calls what this answers. The Connection does not close
   * for idle while it is held, and its idle minute starts when it is let go.
   * Unlike an Attach, a hold keeps the Connection over a return from the
   * background only when its Host Server answers a `ping`.
   */
  hold(host: Host, options?: ScreenOptions): Promise<() => void>;
  /**
   * The Host Problem: why the last try to use the Host could not, or null.
   * Any use that reaches the Host clears it.
   */
  problem(hostId: string): DisconnectReason | null;
  /** Hears every change of a Host's Host Problem. Answers the way to stop hearing. */
  subscribeProblem(listener: (hostId: string) => void): () => void;
  /**
   * Turns a Host off or on for this run. Off closes its Connection at once, and
   * every later request for it fails with `HostOff` before any dial, also when
   * the caller holds a Host record read before it was turned off.
   */
  setHostOff(hostId: string, off: boolean): Promise<void>;
}

/** A request for a Host that is turned off. Nothing reached the Host. */
export class HostOff extends Error {
  constructor(name: string) {
    super(`${name} is turned off.`);
    this.name = 'HostOff';
  }
}

/** An exec that passed its deadline. Its Connection is suspect. */
export class ExecDeadlineError extends Error {
  constructor() {
    super('The Host did not answer in time.');
    this.name = 'ExecDeadlineError';
  }
}

interface Entry {
  host: Host;
  dialed: Promise<Dialed>;
  /** Where `muxify` is on the Host, which the Host Server runs. */
  muxify: MuxifyPath;
  /** The Host CLI install on this Connection, once it has started. It never rejects. */
  install: Promise<HostCliInstall> | null;
  /** The Host Server of this Connection, once it has started. */
  server: HostServer | null;
  /** The tunnels of its Web View's pages, once it is open. */
  routes: HostRoutes | null;
  /** Attaches that hold it. */
  attaches: number;
  /** Screen reads and writes in flight on it, and the screens that hold it. */
  uses: number;
  idle: Timer | null;
  /** What the Attaches on it run when a screen exec passes its deadline. */
  suspects: Set<() => void>;
  gone: boolean;
  /** Names this Connection in the Log, and in its Host Server's `hello`, so the lines of one Connection read together. */
  id: string;
  /** The parts of the connect so far, until its summary line. */
  connect: ConnectTimeline;
}

/** Where a connect is, for its summary line. */
interface ConnectTimeline {
  started: number;
  parts: ConnectPart[];
  /** When the Host Server was started, and when it was first live. */
  serving: number | null;
  live: number | null;
  /** The summary line is written: later restarts of the Host Server have lines of their own. */
  told: boolean;
}

/** A Connection's Log name, as `Mac [c7f3]`. */
function named(entry: Pick<Entry, 'host' | 'id'>): string {
  return `${entry.host.displayName} [${entry.id}]`;
}

/** Four hex digits: enough to tell apart the Connections of one Log, short enough to search for. */
function newConnectionId(): string {
  return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
}

/**
 * The app's SSH Connections: at most one per Host, shared by the Attach and
 * the screens. See ADR 0012.
 *
 * A Connection opens on the first request for its Host. It closes when no
 * Attach holds it and no screen has used it for IDLE_MS, when the library's
 * keepalive finds it dead, when a screen exec passes EXEC_DEADLINE_MS with no
 * Attach on it, and when the app comes back from the background with no
 * Attach on it and its Host Server does not answer a `ping` within
 * EXEC_DEADLINE_MS. The Attach decides about a Connection it holds. See ADR 0031.
 */
export function createHostConnections(options: {
  dial: Dial;
  store: Pick<HostStore, 'rememberFingerprint' | 'pruneSessionPlaces' | 'prunePhoneTabs'>;
  clock?: Clock;
  log?: Log;
  /** The phone's build line, which its Host Server `hello` carries. */
  build?: string;
  /** Makes each Connection's id. Random unless a test names them. */
  connectionId?: () => string;
  /**
   * Starts a Connection's Host Server. The app runs `muxify server` on the
   * Connection; the whole-app harness answers with a fake Host Server here,
   * so every screen above the Connections runs as it does on the phone.
   */
  startServer?: (options: HostServerOptions) => HostServer;
}): HostConnections {
  const { dial, store } = options;
  const clock = options.clock ?? systemClock;
  const log = options.log ?? silentLog;
  const say = speakingAs(log, 'connections');
  const entries = new Map<string, Entry>();
  /** Each Host's latest install, and the Connection it runs on. */
  const installs = new Map<string, { entry: Entry; state: HostCliState }>();
  const hostCliListeners = new Set<(hostId: string, state: HostCliState) => void>();
  /** Each Host's latest Listing feed, and the Connection whose Host Server it follows. */
  const feeds = new Map<string, { entry: Entry; feed: ListingFeed }>();
  const listingListeners = new Set<(hostId: string) => void>();
  /** One value, so a reader that compares snapshots sees no change. */
  const NOT_STARTED: HostCliState = { kind: 'idle' };
  const firstDial = new Map<string, number>();
  const problems = new Map<string, DisconnectReason>();
  const problemListeners = new Set<(hostId: string) => void>();
  /** Hosts turned off in this run: a record read before that carries no flag. */
  const off = new Set<string>();
  let backgrounded = false;
  const lifecycleListeners = new Set<(phase: LifecyclePhase) => void>();

  /** Throws `HostOff` for a Host turned off. Runs before any dial, and sets no Host Problem: the Host is not at fault. */
  function refuseIfOff(host: Host): void {
    if (host.disabled === true || off.has(host.id)) throw new HostOff(host.displayName);
  }

  function open(host: Host, progress?: (step: ConnectStep) => void): Entry {
    const id = (options.connectionId ?? newConnectionId)();
    const name = named({ host, id });
    const connect: ConnectTimeline = { started: clock.now(), parts: [], serving: null, live: null, told: false };
    if (!firstDial.has(host.id)) firstDial.set(host.id, connect.started);
    say(`${name}: connecting to ${host.address}:${host.port}${host.overTailscale ? ' over Tailscale' : ''}`);
    let self: Entry | undefined;
    const dialed = (async () => {
      const { started } = connect;
      let reached: ConnectStep = 'connecting';
      let keyAt: number | null = null;
      let opened: Dialed;
      try {
        opened = await dial(host, () => {
          if (self) void drop(self, 'the keepalive found it dead');
        }, (step) => {
          reached = step;
          if (step === 'signing-in') keyAt = clock.now();
          if (step !== 'connecting') say(`${name}: ${STEP_WORDS[step]}`);
          progress?.(step);
        });
      } catch (error) {
        const at = STEP_WORDS[reached];
        say(`${name}: the dial failed after ${seconds(clock.now() - started)} s at ${at}: ${reasonForConnectFailure(error).detail}`);
        tell(name, connect, `the dial failed at ${at}`);
        throw error;
      }
      const dialMs = clock.now() - started;
      if (opened.verdict.kind === 'first-sight') {
        await store.rememberFingerprint(host.id, opened.fingerprint);
      }
      const { tailscale } = opened;
      const tailscaleMs = tailscale ? tailscale.waitMs + tailscale.dialMs : 0;
      if (tailscale) {
        say(`${name}: tailscale in ${seconds(tailscaleMs)} s (node ${seconds(tailscale.waitMs)}, dial ${seconds(tailscale.dialMs)})`);
        connect.parts.push({ name: 'tailscale', ms: tailscaleMs });
        if (tailscale.route) tellRoute(name, tailscale.route);
      }
      connect.parts.push({ name: 'ssh', ms: dialMs - tailscaleMs });
      const toKey = keyAt === null ? '' : `, Host key after ${seconds(keyAt - started - tailscaleMs)} s`;
      say(`${name}: open; ssh ${seconds(dialMs - tailscaleMs)} s${toKey}; Host key ${opened.verdict.kind}`);
      return opened;
    })();
    const entry: Entry = {
      host,
      dialed,
      id,
      connect,
      muxify: createMuxifyPath((line) => say(`${name}: ${line}`)),
      install: null,
      server: null,
      routes: null,
      attaches: 0,
      uses: 0,
      idle: null,
      suspects: new Set(),
      gone: false,
    };
    self = entry;
    entry.dialed.then(
      (opened) => {
        if (opened.openForward) entry.routes = createHostRoutes(opened.openForward);
        // A changed Host key waits for a screen to accept it: see acquireForScreen().
        if (opened.verdict.kind !== 'changed') begin(entry, opened);
      },
      () => {
        entry.gone = true;
        if (entries.get(host.id) === entry) entries.delete(host.id);
      },
    );
    entries.set(host.id, entry);
    return entry;
  }

  /** Writes the connect's summary line, once. */
  function tell(name: string, connect: ConnectTimeline, end?: string): void {
    if (connect.told) return;
    connect.told = true;
    say(`${name}: ${connectSummary(clock.now() - connect.started, connect.parts, end)}`);
  }

  /**
   * Says the Tailscale path and its round trip. Beside the Host Server's
   * `ping`, which also has the Host's load in it, it tells a slow network
   * from a busy Host.
   */
  function tellRoute(name: string, route: () => Promise<TailnetRoute>): void {
    route().then(
      (found) => {
        const path = found.path === 'relay' ? `relay${found.relay ? ` ${found.relay}` : ''}` : found.path;
        say(`${name}: tailscale path ${path}, ping ${Math.round(found.latencyMs)} ms`);
      },
      (error: unknown) => say(`${name}: tailscale ping failed: ${describeError(error)}`),
    );
  }

  /**
   * Records or clears the Host Problem of `host`. Every use of a Connection
   * ends here, so each screen reads one account of the Host, and not one per
   * reader that met the same fault.
   */
  function setProblem(host: Host, reason: DisconnectReason | null): void {
    if (reason?.kind !== 'host-unreachable' && reason?.kind !== 'transport-lost') firstDial.delete(host.id);
    const held = problems.get(host.id) ?? null;
    if (held === reason || (held && reason && held.kind === reason.kind && held.detail === reason.detail)) return;
    if (reason) problems.set(host.id, reason);
    else problems.delete(host.id);
    say(`${host.displayName}: ${reason ? `Host Problem: ${reason.kind}: ${reason.detail}` : 'Host Problem cleared'}`);
    for (const listener of [...problemListeners]) listener(host.id);
  }

  /** Records `error` as the Host Problem, and answers the error a use throws for it. */
  function unusable(host: Host, error: unknown): HostProblem {
    const problem = new HostProblem(reasonForConnectFailure(error));
    setProblem(host, problem.reason);
    return problem;
  }

  function publish(entry: Entry, state: HostCliState): void {
    const hostId = entry.host.id;
    const latest = installs.get(hostId);
    // An install on a Connection that a newer one replaced has nothing to say.
    if (state.kind !== 'running' && latest && latest.entry !== entry) return;
    installs.set(hostId, { entry, state });
    for (const listener of [...hostCliListeners]) listener(hostId, state);
  }

  /** What a Connection starts once its Host key is accepted: its Host Server and the Host CLI install. */
  function begin(entry: Entry, dialed: Dialed): void {
    serve(entry, dialed);
    install(entry, dialed);
  }

  /**
   * Starts the Host Server of the Connection, once, with the `muxify` that the
   * probe finds. It does not wait for the install, which tells it its answer.
   * It lives as long as the Connection. See ADR 0025.
   */
  function serve(entry: Entry, dialed: Dialed): void {
    if (entry.server || entry.gone || !dialed.openServerChannel) return;
    const { host, connect } = entry;
    const name = named(entry);
    const exec = dialed.transport.exec;
    connect.serving = clock.now();
    entry.server = (options.startServer ?? createHostServer)({
      open: dialed.openServerChannel,
      locate: () => entry.muxify.locate(exec),
      forget: () => entry.muxify.forget(),
      version: async (path) => (await exec(`${shellQuote(path)} --version`)).stdout.trim().split('\n')[0] ?? '',
      connected: () => !entry.gone && dialed.isConnected(),
      build: options.build ?? 'Muxify phone',
      connection: entry.id,
      clock,
      say: (line) => say(`${name}: Host Server: ${line}`),
    });
    entry.server.onState((state) => {
      const now = clock.now();
      if (state.kind === 'live' && connect.live === null && connect.serving !== null) {
        connect.live = now;
        connect.parts.push({ name: 'host-server start', ms: now - connect.serving });
      } else if (state.kind === 'sessions-only') {
        if (connect.serving !== null && connect.live === null) connect.parts.push({ name: 'host-server start', ms: now - connect.serving });
        tell(name, connect, `Sessions only: ${state.reason}`);
      }
    });
    const previous = feeds.get(host.id)?.feed.current();
    const feed = followListing(entry.server, (line) => say(`${name}: Host Server: ${line}`), clock, previous?.received ?? previous?.previous);
    /** The Sessions that the last prune that succeeded kept records for, so a push that changes none of them writes nothing. */
    let prunedFor: string | null = null;
    const changed = () => {
      // A Connection that a newer one replaced has nothing to say.
      if (feeds.get(host.id)?.feed !== feed) return;
      for (const listener of [...listingListeners]) listener(host.id);
      // A snapshot is the Host's whole state, live Sessions and Board alike,
      // so a Session it does not name is gone, and so is its Session Place.
      const { received } = feed.current();
      if (!received) return;
      if (connect.live !== null && !connect.told) {
        connect.parts.push({ name: 'topics', ms: received.at - connect.live });
        tell(name, connect);
      }
      const had = sessionNamesHad(received.snapshot);
      const key = [...had].sort().join('\n');
      if (key !== prunedFor) {
        store.pruneSessionPlaces(host.id, had, new Date(received.at)).then(
          () => { prunedFor = key; },
          (error: unknown) => { say(`${name}: could not prune Session Places: ${describeError(error)}`); },
        );
      }
      // The same for Phone Tabs and their Windows, but only for a snapshot
      // that lists the Windows of every live Session: one that does not say
      // is no proof that a Window is gone. Each such snapshot prunes, also
      // with the same Windows as the last: a Web View still open on a Phone
      // Tab of a gone Window keeps it again, and the next prune must take it.
      const windows = windowIdsHad(received.snapshot);
      if (windows === null) return;
      store.prunePhoneTabs(host.id, windows, new Date(received.at)).catch(
        (error: unknown) => { say(`${name}: could not prune Phone Tabs: ${describeError(error)}`); },
      );
    };
    feeds.set(host.id, { entry, feed });
    feed.onChange(changed);
    changed();
  }

  /**
   * Installs or updates the Host CLI, once per Connection, on a channel of its
   * own: it never goes through withDeadline, so a long download never makes
   * the Connection suspect, and its failure never closes the Connection. It
   * holds the Connection open as a screen's use does, so the idle minute does
   * not cut a download short. See ADR 0016.
   */
  function install(entry: Entry, dialed: Dialed): void {
    if (entry.install || entry.gone || !dialed.openChannel) return;
    entry.uses += 1;
    busy(entry);
    publish(entry, { kind: 'running' });
    const started = clock.now();
    entry.install = installHostCli(dialed.openChannel, { clock }).then((result) => {
      say(`${named(entry)}: Host CLI: ${result.line} (${seconds(clock.now() - started)} s)`);
      // A new `muxify`: the Host Server forgets the path and starts on it.
      entry.server?.installAnswered(result);
      entry.uses -= 1;
      settle(entry);
      publish(entry, { kind: 'done', result });
      return result;
    });
  }

  /**
   * After a return from the background: a Connection with no Attach stays
   * when its Host Server answers a `ping` in time, and its Listing is read
   * again on it, one round trip in place of a new dial. See ADR 0031.
   */
  function askAfterReturn(entry: Entry, server: HostServer): void {
    const name = named(entry);
    say(`${name}: asking its Host Server after the return`);
    const asked = clock.now();
    const answered = new Promise<boolean>((resolve) => {
      const timer = clock.after(EXEC_DEADLINE_MS, () => resolve(false));
      const settled = (ok: boolean) => () => {
        clock.cancel(timer);
        resolve(ok);
      };
      server.request({ ping: {} }).then(settled(true), settled(false));
    });
    void answered.then((ok) => {
      if (entry.gone) return;
      if (!ok) {
        void drop(entry, 'its Host Server did not answer after the app came back from the background');
        return;
      }
      say(`${name}: its Host Server answered after the return in ${seconds(clock.now() - asked)} s; reading the Listing again`);
      feedOf(entry)?.refresh();
    });
  }

  /** The Listing feed that follows this Connection's Host Server, or null when a newer Connection's replaced it. */
  function feedOf(entry: Entry): ListingFeed | null {
    const latest = feeds.get(entry.host.id);
    return latest?.entry === entry ? latest.feed : null;
  }

  /** Closes the Connection. Answers when the socket is shut. */
  function drop(entry: Entry, why: string): Promise<void> {
    if (entry.gone) return Promise.resolve();
    entry.gone = true;
    clock.cancel(entry.idle);
    entry.idle = null;
    entry.server?.close();
    void entry.routes?.closeAll();
    if (entries.get(entry.host.id) === entry) entries.delete(entry.host.id);
    say(`${named(entry)}: closed (${why})`);
    tell(named(entry), entry.connect, `closed (${why})`);
    return entry.dialed.then((dialed) => dialed.disconnect()).catch(() => {});
  }

  function busy(entry: Entry): void {
    clock.cancel(entry.idle);
    entry.idle = null;
  }

  function settle(entry: Entry): void {
    if (entry.gone || entry.attaches > 0 || entry.uses > 0) return;
    entry.idle = clock.after(IDLE_MS, () => void drop(entry, 'idle'));
  }

  /** The Host's Connection, open and connected, made new when the one held is dead. */
  async function acquire(host: Host, progress?: (step: ConnectStep) => void, onWaiting?: (since: number) => void): Promise<{ entry: Entry; dialed: Dialed }> {
    for (;;) {
      const held = entries.get(host.id);
      const entry = held ?? open(host, progress);
      const since = firstDial.get(host.id);
      if (since !== undefined) onWaiting?.(since);
      const dialed = await entry.dialed;
      if (!entry.gone && dialed.isConnected()) return { entry, dialed };
      void drop(entry, 'it was no longer connected');
      if (!held) throw new Error('The Connection closed as it opened.');
    }
  }

  function checkHostKey(entry: Entry, dialed: Dialed, options: ScreenOptions | undefined): void {
    const accepted = options?.onHostKey?.(dialed.verdict, dialed.fingerprint) ?? dialed.verdict.kind !== 'changed';
    if (accepted) return;
    // A background request must not close the Attach that asks the user about this key.
    if (options?.onHostKey && entry.attaches === 0) void drop(entry, 'its Host key was refused');
    else if (entry.idle === null) settle(entry);
    throw Object.assign(new Error('The Host key was rejected.'), { code: 'HOST_KEY_REJECTED' });
  }

  /**
   * The Host's Connection for a screen: its Host key checked first, and only
   * then its Host Server and the Host CLI install started on it.
   */
  async function acquireForScreen(host: Host, options: ScreenOptions | undefined): Promise<{ entry: Entry; dialed: Dialed }> {
    refuseIfOff(host);
    let entry: Entry;
    let dialed: Dialed;
    try {
      ({ entry, dialed } = await acquire(host, options?.progress, options?.onWaiting));
      checkHostKey(entry, dialed, options);
    } catch (error) {
      throw unusable(host, error);
    }
    setProblem(host, null);
    begin(entry, dialed);
    // A minute apart, so a screen that reads again on each Sessions only cannot start the server in a loop.
    entry.server?.tryAgain(STOP_WINDOW_MS);
    return { entry, dialed };
  }

  function suspect(entry: Entry): void {
    if (entry.attaches > 0) {
      say(`${named(entry)}: an exec passed its ${seconds(EXEC_DEADLINE_MS)} s deadline; asking the Attach`);
      for (const check of [...entry.suspects]) check();
      return;
    }
    void drop(entry, `an exec passed its ${seconds(EXEC_DEADLINE_MS)} s deadline`);
  }

  function withDeadline(entry: Entry, transport: TmuxTransport): TmuxTransport {
    return {
      ...transport,
      exec: (command) =>
        new Promise((resolve, reject) => {
          const timer = clock.after(EXEC_DEADLINE_MS, () => {
            suspect(entry);
            reject(new ExecDeadlineError());
          });
          transport.exec(command).then(
            (result) => {
              clock.cancel(timer);
              resolve(result);
            },
            (error: unknown) => {
              clock.cancel(timer);
              reject(error);
            },
          );
        }),
    };
  }

  /** One run of a screen's work on the Host's Connection: its value, or the error and if the Connection was the cause. */
  async function attempt<T>(
    host: Host,
    work: ScreenUse<T>,
    options: ScreenOptions | undefined,
  ): Promise<{ value: T } | { error: unknown; failedByConnection: boolean }> {
    const { entry, dialed } = await acquireForScreen(host, options);
    entry.uses += 1;
    busy(entry);
    try {
      return { value: await work(withDeadline(entry, dialed.transport)) };
    } catch (error) {
      return { error, failedByConnection: error instanceof ExecDeadlineError || !dialed.isConnected() };
    } finally {
      entry.uses -= 1;
      settle(entry);
    }
  }

  async function read<T>(host: Host, work: ScreenUse<T>, options: ScreenOptions | undefined): Promise<T> {
    const started = clock.now();
    const first = await attempt(host, work, options);
    if ('value' in first) return first.value;
    if (!first.failedByConnection) throw first.error;
    say(`${host.displayName}: the read failed on its Connection after ${seconds(clock.now() - started)} s; reading again`);
    const second = await attempt(host, work, options);
    if ('value' in second) return second.value;
    throw second.failedByConnection ? unusable(host, second.error) : second.error;
  }

  /**
   * A write with no answer may have reached the Host, so a second send could
   * apply it two times. That is why a write is not sent again as a read is.
   * Host Writes with a Request id go on the Host Server, which sends them
   * again safely: see host-write-request.
   */
  async function write<T>(host: Host, work: ScreenUse<T>, options: ScreenOptions | undefined): Promise<T> {
    const first = await attempt(host, work, options);
    if ('value' in first) return first.value;
    if (first.failedByConnection) throw new WriteOutcomeUnknown(false, first.error);
    throw first.error;
  }

  return {
    async openConnection(host: Host, progress?: (step: ConnectStep) => void): Promise<HostConnection> {
      refuseIfOff(host);
      let opened: { entry: Entry; dialed: Dialed };
      try {
        opened = await acquire(host, progress);
      } catch (error) {
        throw unusable(host, error);
      }
      setProblem(host, null);
      const { entry, dialed } = opened;
      entry.attaches += 1;
      busy(entry);
      const mine = new Set<() => void>();
      let released = false;

      function release(discard: boolean): Promise<void> {
        if (released) return Promise.resolve();
        released = true;
        entry.attaches -= 1;
        for (const check of mine) entry.suspects.delete(check);
        if (discard || !dialed.isConnected()) {
          return drop(entry, discard ? 'the Attach let it go' : 'it was no longer connected');
        }
        settle(entry);
        return Promise.resolve();
      }

      return {
        transport: dialed.transport,
        // Through the Host Server, read when an upload starts; the script only in Sessions only.
        upload: attachmentUpload(() => entry.server, dialed.upload),
        fingerprint: dialed.fingerprint,
        verdict: dialed.verdict,
        hostKeyAccepted() {
          if (released || entry.gone || dialed.verdict.kind !== 'changed') return;
          dialed.verdict = { kind: 'known' };
          setProblem(host, null);
          begin(entry, dialed);
        },
        close: () => release(false),
        discard: () => release(true),
        suspected(check: () => void): () => void {
          mine.add(check);
          entry.suspects.add(check);
          return () => {
            mine.delete(check);
            entry.suspects.delete(check);
          };
        },
      };
    },

    read,
    write,

    hostCli: (hostId) => installs.get(hostId)?.state ?? NOT_STARTED,

    routeWeb: (hostId, host, port) =>
      routeRequest(async () => {
        const entry = entries.get(hostId);
        if (!entry) return null;
        // The dial may still run: the page's request waits for it, as a screen's read does.
        const opened = await entry.dialed.then(() => true, () => false);
        return opened && !entry.gone ? entry.routes : null;
      }, host, port),
    hostServer: (hostId) => entries.get(hostId)?.server ?? null,

    async onServer(host, work, options) {
      const { entry } = await acquireForScreen(host, options);
      const { server } = entry;
      if (!server) throw new Error(topicsUnavailable(host.displayName, 'its Connection runs no Host Server.'));
      const state = server.state();
      if (state.kind === 'sessions-only') {
        const words = topicsUnavailable(host.displayName, state.reason);
        // A reason of more than one sentence, such as a phone too old for the Host, ends with its own full stop.
        throw new Error(words.endsWith('.') ? words : `${words}.`);
      }
      entry.uses += 1;
      busy(entry);
      try {
        return await work(server);
      } finally {
        entry.uses -= 1;
        settle(entry);
      }
    },

    listing: (hostId) => feeds.get(hostId)?.feed.current() ?? null,

    subscribeListing(listener) {
      listingListeners.add(listener);
      return () => {
        listingListeners.delete(listener);
      };
    },

    async hold(host, options) {
      const { entry } = await acquireForScreen(host, options);
      entry.uses += 1;
      busy(entry);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.uses -= 1;
        settle(entry);
      };
    },

    problem: (hostId) => problems.get(hostId) ?? null,

    async setHostOff(hostId, turnOff) {
      if (!turnOff) {
        off.delete(hostId);
        return;
      }
      off.add(hostId);
      firstDial.delete(hostId);
      problems.delete(hostId);
      const entry = entries.get(hostId);
      if (entry) await drop(entry, 'the Host was turned off');
    },

    subscribeProblem(listener) {
      problemListeners.add(listener);
      return () => {
        problemListeners.delete(listener);
      };
    },

    subscribeHostCli(listener) {
      hostCliListeners.add(listener);
      return () => {
        hostCliListeners.delete(listener);
      };
    },

    subscribeLifecycle(listener) {
      lifecycleListeners.add(listener);
      return () => {
        lifecycleListeners.delete(listener);
      };
    },

    lifecycleChanged(phase: LifecyclePhase): void {
      for (const listener of [...lifecycleListeners]) listener(phase);
      if (phase === 'background') {
        backgrounded = true;
        // From now no list on screen is known to be the Host's.
        for (const { feed } of feeds.values()) feed.pause();
        return;
      }
      if (phase !== 'active' || !backgrounded) return;
      backgrounded = false;
      for (const { feed } of feeds.values()) feed.resume();
      // Keepalives stop while iOS suspends the app, so a Connection may have
      // died with nothing to say so. One that an Attach holds is the Attach's
      // to check; if the Attach drops it, the next Connection's feed replaces this one.
      for (const entry of [...entries.values()]) {
        if (entry.attaches > 0) {
          // An Attach can hold one Connection for hours, so its Host Server is asked again here, not on a new dial.
          entry.server?.tryAgain();
          feedOf(entry)?.refresh();
        } else if (entry.server?.state().kind === 'live') askAfterReturn(entry, entry.server);
        else void drop(entry, 'the app came back from the background');
      }
    },
  };
}
