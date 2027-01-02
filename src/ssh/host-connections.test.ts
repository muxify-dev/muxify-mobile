import { createLinkFaults } from './link-faults/link-faults';
import { withLinkFaults } from './link-faults/with-link-faults';
import { createTestClock } from '@/lib/test-clock';
import { createOutbox } from '@/outbox/outbox';
import { hostDoor } from '@/ssh/host-call';
import { HostProblem } from '@/ssh/failures';
import type { KeyVerdict } from '@/ssh/host-key';
import type { Host } from '@/storage/records';
import { reasonForConnectFailure } from '@/tmux/disconnect-reason';
import type { TmuxExecResult, TmuxTransport } from '@/tmux/transport';
import { INSTALL_TIMEOUT_MS, type HostCliState } from '@/topics/host-cli-install';
import { sendEnvironment } from '@/topics/host-write-request';
import type { TopicId } from '@/topics/environment';
import { newRequestId, WriteOutcomeUnknown } from '@/topics/request';

import {
  createHostConnections,
  EXEC_DEADLINE_MS,
  HostOff,
  IDLE_MS,
  type Dialed, type TailscaleLeg,
} from './host-connections';
import { HELLO_TIMEOUT_MS } from './host-server-channel';
import { STOP_WINDOW_MS } from './host-server';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => { throw new Error('the tests give the Connections'); } }));

const HOST: Host = {
  id: 'h1',
  displayName: 'Mac',
  address: '10.0.0.1',
  port: 22,
  identityId: 'i1',
};

const OK: TmuxExecResult = { stdout: '', stderr: '', exitCode: 0 };

/** An SSH Connection that answers every exec, until the test says otherwise. */
interface FakeLink {
  execs: string[];
  connected: boolean;
  disconnected: boolean;
  /** The Connection breaks at an exec that has this text. */
  breaksOn?: string;
  /** The non-PTY channels opened on it: the Host CLI install's. */
  channels: FakeChannel[];
  /** The Host Server channels opened on it. */
  servers: FakeChannel[];
  /** The forwards opened on it for the Web View, by `host:port`, and whether each is closed. */
  forwards: { target: string; localPort: number; closed: boolean; ended: () => void }[];
}

/** A non-PTY channel, which the test answers as the Host would. */
interface FakeChannel {
  command: string;
  closed: boolean;
  /** The frames the phone wrote on it, parsed. Only a Host Server channel keeps them. */
  frames: Record<string, unknown>[];
  print(text: string): void;
  exit(code?: number): void;
}

function setup(options: {
  verdict?: KeyVerdict;
  channels?: boolean;
  dialFails?: () => boolean;
  /** Each Connection can run a Host Server, which says this `hello` once its channel opens. */
  serverHello?: string;
  /** A Host Server channel opened while this says so never says its `hello`. */
  serverSilent?: () => boolean;
  /** Each prune of Session Places fails while this says so. */
  pruneFails?: () => boolean;
  /** Each dial goes over the in-app Tailscale node, which took this. */
  tailscale?: TailscaleLeg;
  /** How long each dial takes, on the test clock. */
  dialTakes?: number;
  /** Each Connection can open forwards for the Web View. */
  forwards?: boolean;
} = {}) {
  const clock = createTestClock();
  const faults = createLinkFaults(clock);
  const links: FakeLink[] = [];
  const remembered: string[] = [];
  const pruned: { hostId: string; had: string[]; readAt: number }[] = [];
  const prunedWindows: { hostId: string; had: string[]; readAt: number }[] = [];
  const logged: string[] = [];
  let ids = 0;
  const connections = createHostConnections({
    clock,
    connectionId: () => `c${(ids += 1)}`,
    log: { record: (tag, text) => logged.push(`${tag}: ${text}`) },
    store: {
      rememberFingerprint: (_hostId: string, fingerprint: string) => {
        remembered.push(fingerprint);
        return Promise.resolve();
      },
      pruneSessionPlaces: (hostId: string, had: ReadonlySet<string>, readAt: Date) => {
        pruned.push({ hostId, had: [...had].sort(), readAt: readAt.getTime() });
        return options.pruneFails?.() ? Promise.reject(new Error('the disk is full')) : Promise.resolve();
      },
      prunePhoneTabs: (hostId: string, had: ReadonlySet<string>, readAt: Date) => {
        prunedWindows.push({ hostId, had: [...had].sort(), readAt: readAt.getTime() });
        return Promise.resolve();
      },
    },
    dial: withLinkFaults((_host, _dropped, progress): Promise<Dialed> => {
      progress?.('checking-host-key');
      progress?.('signing-in');
      if (options.dialFails?.()) return Promise.reject(new Error('no route to the Host'));
      clock.advance(options.dialTakes ?? 0);
      const link: FakeLink = {
        execs: [],
        connected: true,
        disconnected: false,
        channels: [],
        servers: [],
        forwards: [],
      };
      links.push(link);
      const transport: TmuxTransport = {
        exec: (command) => {
          link.execs.push(command);
          if (link.breaksOn && command.includes(link.breaksOn)) link.connected = false;
          if (!link.connected) return Promise.reject(new Error('channel closed'));
          if (command === 'command -v muxify') {
            return Promise.resolve({ ...OK, stdout: '/usr/local/bin/muxify\n' });
          }
          return Promise.resolve(OK);
        },
        openTerminal: () => Promise.reject(new Error('not in this test')),
        openControl: () => Promise.reject(new Error('not in these tests')),
      };
      const openChannel: Dialed['openChannel'] = (command, events) => {
        const channel: FakeChannel = {
          command,
          closed: false,
          frames: [],
          print: (text) => events.onData(new TextEncoder().encode(text).buffer as ArrayBuffer),
          exit: (code) => {
            channel.closed = true;
            events.onClosed(code);
          },
        };
        link.channels.push(channel);
        return Promise.resolve({
          close: () => {
            channel.closed = true;
            return Promise.resolve();
          },
        });
      };
      const openServerChannel: Dialed['openServerChannel'] = (command, events) => {
        const channel: FakeChannel = {
          command,
          closed: false,
          frames: [],
          print: (text) => events.onData(new TextEncoder().encode(text).buffer as ArrayBuffer),
          exit: (code) => {
            if (channel.closed) return;
            channel.closed = true;
            events.onClosed(code);
          },
        };
        link.servers.push(channel);
        if (!options.serverSilent?.()) setTimeout(() => channel.print(`MUXIFY-PROTOCOL\n${options.serverHello}\n`), 0);
        return Promise.resolve({
          write: (bytes: Uint8Array) => {
            for (const line of new TextDecoder().decode(bytes).split('\n')) {
              if (line !== '') channel.frames.push(JSON.parse(line) as Record<string, unknown>);
            }
          },
          close: () => {
            channel.closed = true;
            return Promise.resolve();
          },
        });
      };
      const openForward: Dialed['openForward'] = async (host, port, onClosed) => {
        const forward = { target: `${host}:${port}`, localPort: 41000 + link.forwards.length, closed: false, ended: onClosed };
        link.forwards.push(forward);
        return { localPort: forward.localPort, close: async () => void (forward.closed = true) };
      };
      return Promise.resolve({
        transport,
        ...(options.forwards ? { openForward } : {}),
        ...(options.channels ? { openChannel } : {}),
        ...(options.serverHello ? { openServerChannel } : {}),
        fingerprint: `SHA256:${links.length}`,
        verdict: options.verdict ?? { kind: 'first-sight' },
        ...(options.tailscale ? { tailscale: options.tailscale } : {}),
        isConnected: () => link.connected,
        disconnect: () => {
          link.connected = false;
          link.disconnected = true;
          for (const channel of [...link.channels, ...link.servers]) if (!channel.closed) channel.exit();
          return Promise.resolve();
        },
      });
    }, faults, clock),
  });
  return { faults, clock, links, remembered, pruned, prunedWindows, logged, connections };
}

/** Lets every promise that can settle, settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const ls = (transport: TmuxTransport) => transport.exec('tmux ls');

describe('the app’s Connections', () => {
  it('dials a new Connection once the Attach discards the one it held', async () => {
    const { links, connections } = setup();
    const held = await connections.openConnection(HOST);

    await held.discard?.();
    await connections.read(HOST, ls);

    expect(links).toHaveLength(2);
    expect(links[0]?.disconnected).toBe(true);
  });

  it('closes the Connection of a Host turned off, and dials it no more until it is turned on', async () => {
    const { links, connections } = setup();
    const release = await connections.hold(HOST);

    await connections.setHostOff(HOST.id, true);

    expect(links[0]?.disconnected).toBe(true);
    // A record read before the Host was turned off carries no flag: the Connections still refuse it.
    await expect(connections.read(HOST, ls)).rejects.toBeInstanceOf(HostOff);
    await expect(connections.openConnection(HOST)).rejects.toBeInstanceOf(HostOff);
    await expect(connections.hold(HOST)).rejects.toBeInstanceOf(HostOff);
    await expect(connections.onServer({ ...HOST, disabled: true }, async () => 0)).rejects.toBeInstanceOf(HostOff);
    expect(links).toHaveLength(1);
    expect(connections.problem(HOST.id)).toBeNull();
    release();

    await connections.setHostOff(HOST.id, false);
    await connections.read(HOST, ls);
    expect(links).toHaveLength(2);
  });

  it('refuses a record that is flagged off at a start of the app, before any dial', async () => {
    const { links, connections } = setup();

    await expect(connections.read({ ...HOST, disabled: true }, ls)).rejects.toBeInstanceOf(HostOff);

    expect(links).toHaveLength(0);
  });

  it('tells the Attach and the Log each connect step of a dial', async () => {
    const { logged, connections } = setup();
    const steps: string[] = [];

    await connections.openConnection(HOST, (step) => steps.push(step));

    expect(steps).toEqual(['checking-host-key', 'signing-in']);
    expect(logged).toEqual(expect.arrayContaining([
      'connections: Mac [c1]: connecting to 10.0.0.1:22',
      'connections: Mac [c1]: checking the Host key',
      'connections: Mac [c1]: signing in',
    ]));
  });

  it('logs the step a failed dial reached, and why it failed', async () => {
    const { logged, connections } = setup({ dialFails: () => true });

    await expect(connections.read(HOST, ls)).rejects.toBeInstanceOf(HostProblem);

    const reason = reasonForConnectFailure(new Error('no route to the Host')).detail;
    expect(logged).toContain(`connections: Mac [c1]: the dial failed after 0.0 s at signing in: ${reason}`);
  });

  it('runs two reads on one Connection', async () => {
    const { links, connections } = setup();

    await connections.read(HOST, ls);
    await connections.read(HOST, ls);

    expect(links).toHaveLength(1);
    expect(links[0]?.execs).toEqual(['tmux ls', 'tmux ls']);
  });

  it('opens the Connection once for reads that start together', async () => {
    const { links, connections } = setup();

    await Promise.all([connections.read(HOST, ls), connections.read(HOST, ls)]);

    expect(links).toHaveLength(1);
  });

  it('gives the Attach and a screen the same Connection', async () => {
    const { links, connections } = setup();

    const attach = await connections.openConnection(HOST);
    await connections.read(HOST, ls);
    await attach.transport.exec('tmux display-message');

    expect(links).toHaveLength(1);
  });

  it('remembers a Host key seen for the first time', async () => {
    const { remembered, connections } = setup();

    await connections.read(HOST, ls);

    expect(remembered).toEqual(['SHA256:1']);
  });

  it('closes a Connection that no screen has used for a minute', async () => {
    const { clock, links, connections } = setup();

    await connections.read(HOST, ls);
    clock.advance(IDLE_MS - 1);
    expect(links[0]?.disconnected).toBe(false);
    clock.advance(1);
    await settle();
    expect(links[0]?.disconnected).toBe(true);

    await connections.read(HOST, ls);
    expect(links).toHaveLength(2);
  });

  describe('the Web View of a Host', () => {
    it('sends a Host-only address down a tunnel of the open Connection, one for each host and port', async () => {
      const { links, connections } = setup({ forwards: true });
      await connections.read(HOST, ls);

      const first = await connections.routeWeb(HOST.id, 'localhost', 5173);
      const second = await connections.routeWeb(HOST.id, 'localhost', 5173);
      const other = await connections.routeWeb(HOST.id, 'devbox', 80);

      expect(first).toEqual({ kind: 'tunnel', port: 41000 });
      expect(second).toEqual(first);
      expect(other).toEqual({ kind: 'tunnel', port: 41001 });
      expect(links[0].forwards.map((forward) => forward.target)).toEqual(['localhost:5173', 'devbox:80']);
    });

    it('sends a public address direct, with no Connection', async () => {
      const { links, connections } = setup({ forwards: true });

      expect(await connections.routeWeb(HOST.id, 'github.com', 443)).toEqual({ kind: 'direct' });
      expect(links).toHaveLength(0);
    });

    it('refuses a Host-only address while the Host has no Connection', async () => {
      const { links, connections } = setup({ forwards: true });

      expect(await connections.routeWeb(HOST.id, 'localhost', 5173)).toEqual({ kind: 'refuse', reason: 'the Host is not connected' });
      expect(links).toHaveLength(0);
    });

    it('closes the tunnels when the Connection closes, and refuses until a new one opens', async () => {
      const { clock, links, connections } = setup({ forwards: true });
      await connections.read(HOST, ls);
      await connections.routeWeb(HOST.id, 'localhost', 5173);

      clock.advance(IDLE_MS);
      await settle();

      expect(links[0].disconnected).toBe(true);
      expect(links[0].forwards.map((forward) => forward.closed)).toEqual([true]);
      expect(await connections.routeWeb(HOST.id, 'localhost', 5173)).toEqual({ kind: 'refuse', reason: 'the Host is not connected' });
    });

    it('refuses on a Connection that cannot open forwards', async () => {
      const { connections } = setup();
      await connections.read(HOST, ls);

      expect(await connections.routeWeb(HOST.id, 'localhost', 5173)).toEqual({ kind: 'refuse', reason: 'the Host is not connected' });
    });
  });

  it('keeps a Connection open while the Attach holds it, and starts the minute when it lets go', async () => {
    const { clock, links, connections } = setup();

    const attach = await connections.openConnection(HOST);
    await connections.read(HOST, ls);
    clock.advance(IDLE_MS * 3);
    await settle();
    expect(links[0]?.disconnected).toBe(false);

    await attach.close();
    expect(links[0]?.disconnected).toBe(false);
    clock.advance(IDLE_MS);
    await settle();
    expect(links[0]?.disconnected).toBe(true);
  });

  it('keeps a Connection open past the minute while a screen holds it, and starts the minute when it lets go', async () => {
    const { clock, links, connections } = setup();

    const release = await connections.hold(HOST);
    clock.advance(IDLE_MS * 3);
    await settle();
    expect(links).toHaveLength(1);
    expect(links[0]?.disconnected).toBe(false);

    release();
    release();
    clock.advance(IDLE_MS - 1);
    await settle();
    expect(links[0]?.disconnected).toBe(false);
    clock.advance(1);
    await settle();
    expect(links[0]?.disconnected).toBe(true);
  });

  it('tells a hold the steps of the dial it starts, and nothing when the Connection is live', async () => {
    const { connections } = setup();
    const steps: string[] = [];

    const first = await connections.hold(HOST, { progress: (step) => steps.push(step) });
    expect(steps).toEqual(['checking-host-key', 'signing-in']);

    const second = await connections.hold(HOST, { progress: (step) => steps.push(`again ${step}`) });
    expect(steps).toEqual(['checking-host-key', 'signing-in']);
    first();
    second();
  });

  it('closes, on return from the background, a Connection that only a screen holds', async () => {
    const { links, connections } = setup();
    await connections.hold(HOST);

    connections.lifecycleChanged('background');
    connections.lifecycleChanged('active');
    await settle();

    expect(links[0]?.disconnected).toBe(true);
  });

  it('reads once more on a new Connection when an exec passes its deadline', async () => {
    const { faults, clock, links, connections } = setup();
    await connections.read(HOST, ls);
    faults.start('connection.silent');

    const read = connections.read(HOST, ls);
    await settle();
    clock.advance(EXEC_DEADLINE_MS);
    faults.stop('connection.silent');
    await read;

    expect(links).toHaveLength(2);
    expect(links[0]?.disconnected).toBe(true);
    expect(links[1]?.execs).toEqual(['tmux ls']);
  });

  it('reads only once more, and then gives the deadline', async () => {
    const { faults, clock, links, connections } = setup();
    await connections.read(HOST, ls);
    faults.start('connection.silent');

    const read = connections.read(HOST, (transport) => {
      return ls(transport);
    });
    const failed = expect(read).rejects.toMatchObject({ reason: { kind: 'host-unreachable', detail: 'The Host did not answer in time.' } });
    await settle();
    clock.advance(EXEC_DEADLINE_MS);
    await settle();
    clock.advance(EXEC_DEADLINE_MS);
    await failed;

    expect(links).toHaveLength(2);
  });

  it('never sends again a write that has no Request id, and says that it may have reached the Host', async () => {
    const { faults, clock, links, connections } = setup();
    await connections.read(HOST, ls);
    faults.start('connection.silent');

    const write = connections.write(HOST, (transport) => transport.exec('muxify topic new'));
    const failed = expect(write).rejects.toMatchObject({ name: 'WriteOutcomeUnknown', resent: false });
    await settle();
    clock.advance(EXEC_DEADLINE_MS);
    await failed;

    expect(links).toHaveLength(1);
    expect(links[0]?.execs.filter((command) => command === 'muxify topic new')).toHaveLength(1);
  });

  it('fails a write with the error of the dial when no Connection opens, because nothing went out', async () => {
    const { connections } = setup({ dialFails: () => true });

    const write = connections.write(HOST, (transport) => transport.exec('muxify topic new'));

    await expect(write).rejects.toThrow('no route to the Host');
    await expect(write).rejects.not.toBeInstanceOf(WriteOutcomeUnknown);
  });

  it('asks the Attach, and does not close its Connection, when an exec passes its deadline', async () => {
    const { faults, clock, links, connections } = setup();
    const attach = await connections.openConnection(HOST);
    let asked = 0;
    attach.suspected?.(() => {
      asked += 1;
      faults.stop('connection.silent');
    });
    faults.start('connection.silent');

    const read = connections.read(HOST, ls);
    await settle();
    clock.advance(EXEC_DEADLINE_MS);
    await read;

    expect(asked).toBe(1);
    expect(links).toHaveLength(1);
    expect(links[0]?.disconnected).toBe(false);
  });

  it('connects again after the keepalive finds the Connection dead', async () => {
    const { faults, links, connections } = setup();
    await connections.read(HOST, ls);

    faults.start('connection.drops');
    faults.stop('connection.drops');
    await connections.read(HOST, ls);

    expect(links).toHaveLength(2);
    expect(links[0]?.disconnected).toBe(true);
  });

  it('gives the screens the new Connection once the Attach replaces its own', async () => {
    const { links, connections } = setup();
    const first = await connections.openConnection(HOST);
    links[0]!.connected = false;

    await first.discard?.();
    await connections.openConnection(HOST);
    await connections.read(HOST, ls);

    expect(links).toHaveLength(2);
    expect(links[0]?.disconnected).toBe(true);
    expect(links[1]?.execs).toEqual(['tmux ls']);
  });

  it('closes, on return from the background, a Connection no Attach holds', async () => {
    const { links, connections } = setup();
    await connections.read(HOST, ls);
    const other = { ...HOST, id: 'h2' };
    await connections.openConnection(other);

    connections.lifecycleChanged('background');
    connections.lifecycleChanged('active');
    await settle();

    expect(links[0]?.disconnected).toBe(true);
    expect(links[1]?.disconnected).toBe(false);
  });

  it('closes the Connection when the caller refuses its Host key', async () => {
    const { links, connections } = setup({ verdict: { kind: 'changed', stored: 'SHA256:old' } });

    const read = connections.read(HOST, ls, { onHostKey: () => false });

    await expect(read).rejects.toMatchObject({ reason: { kind: 'host-key' } });
    await settle();
    expect(links[0]?.disconnected).toBe(true);
    expect(links[0]?.execs).toEqual([]);
  });
});

describe('the Host CLI install', () => {
  it('starts once when the Connection opens, on a channel of its own', async () => {
    const { links, connections } = setup({ channels: true });

    await connections.read(HOST, ls);
    await connections.read(HOST, ls);
    await connections.openConnection(HOST);

    expect(links).toHaveLength(1);
    expect(links[0]?.channels).toHaveLength(1);
    expect(links[0]?.channels[0]?.command).toContain('install.sh');
    expect(links[0]?.execs).toEqual(['tmux ls', 'tmux ls']);
    expect(connections.hostCli(HOST.id)).toEqual({ kind: 'running' });
  });

  it('does not make a screen read wait for it', async () => {
    const { links, connections } = setup({ channels: true });

    await connections.read(HOST, ls);

    expect(links[0]?.channels[0]?.closed).toBe(false);
    expect(links[0]?.execs).toEqual(['tmux ls']);
  });

  it('writes its line to the Log, and says it to whoever listens', async () => {
    const { links, logged, connections } = setup({ channels: true });
    const heard: [string, HostCliState][] = [];
    connections.subscribeHostCli((hostId, state) => heard.push([hostId, state]));

    await connections.read(HOST, ls);
    links[0]!.channels[0]!.print('current abc1234 1700000000\n');
    await settle();

    expect(logged).toContain('connections: Mac [c1]: Host CLI: current abc1234 1700000000 (0.0 s)');
    const done: HostCliState = {
      kind: 'done',
      result: { kind: 'current', text: 'abc1234 1700000000', line: 'current abc1234 1700000000' },
    };
    expect(heard).toEqual([['h1', { kind: 'running' }], ['h1', done]]);
    expect(connections.hostCli(HOST.id)).toEqual(done);
  });

  it('runs again on a new Connection after a drop', async () => {
    const { faults, links, logged, connections } = setup({ channels: true });
    await connections.read(HOST, ls);
    links[0]!.channels[0]!.print('current abc 1\n');
    await settle();

    faults.start('connection.drops');
    faults.stop('connection.drops');
    await connections.read(HOST, ls);

    expect(links).toHaveLength(2);
    expect(links[1]?.channels).toHaveLength(1);
    expect(connections.hostCli(HOST.id)).toEqual({ kind: 'running' });
    links[1]!.channels[0]!.print('current abc 1\n');
    await settle();
    expect(logged.filter((line) => line.includes('Host CLI:'))).toHaveLength(2);
  });

  it('keeps an old Connection’s install from speaking over the new one’s', async () => {
    const { faults, connections } = setup({ channels: true });
    await connections.read(HOST, ls);

    faults.start('connection.drops');
    faults.stop('connection.drops');
    await connections.read(HOST, ls);
    await settle();

    expect(connections.hostCli(HOST.id)).toEqual({ kind: 'running' });
  });

  it('leaves the Connection up when it fails', async () => {
    const { links, logged, connections } = setup({ channels: true });
    await connections.read(HOST, ls);

    links[0]!.channels[0]!.print('failed: neither curl nor wget\n');
    await settle();
    await connections.read(HOST, ls);

    expect(logged).toContain('connections: Mac [c1]: Host CLI: failed: neither curl nor wget (0.0 s)');
    expect(links).toHaveLength(1);
    expect(links[0]?.disconnected).toBe(false);
  });

  it('leaves the Connection and the Attach alone when it times out', async () => {
    const { clock, links, logged, connections } = setup({ channels: true });
    const attach = await connections.openConnection(HOST);
    const suspected = jest.fn();
    attach.suspected?.(suspected);
    await settle();

    clock.advance(INSTALL_TIMEOUT_MS);
    await settle();
    await connections.read(HOST, ls);

    expect(logged).toContain('connections: Mac [c1]: Host CLI: failed: no answer in 3 minutes (180.0 s)');
    expect(links[0]?.channels[0]?.closed).toBe(true);
    expect(links).toHaveLength(1);
    expect(links[0]?.disconnected).toBe(false);
    expect(suspected).not.toHaveBeenCalled();
  });

  it('keeps the Connection open while it runs, and starts the idle minute when it ends', async () => {
    const { clock, links, connections } = setup({ channels: true });
    await connections.read(HOST, ls);

    clock.advance(IDLE_MS * 2);
    await settle();
    expect(links[0]?.disconnected).toBe(false);

    links[0]!.channels[0]!.print('current abc 1\n');
    await settle();
    clock.advance(IDLE_MS);
    await settle();
    expect(links[0]?.disconnected).toBe(true);
  });

  it('waits for a changed Host key to be accepted, and never runs on a refused one', async () => {
    const { links, connections } = setup({ channels: true, verdict: { kind: 'changed', stored: 'SHA256:old' } });

    await expect(connections.read(HOST, ls, { onHostKey: () => false })).rejects.toMatchObject({ reason: { kind: 'host-key' } });
    expect(links[0]?.channels).toHaveLength(0);

    await connections.read(HOST, ls, { onHostKey: () => true });
    expect(links[1]?.channels).toHaveLength(1);
  });
});

describe('the Host Problem', () => {
  it('counts from the first dial for every screen until the Host answers', async () => {
    let down = true;
    const { connections, clock } = setup({ dialFails: () => down });
    const onWaiting = jest.fn();
    const first = clock.now();
    await expect(connections.hold(HOST, { onWaiting })).rejects.toBeInstanceOf(HostProblem);
    clock.advance(18_000);
    await expect(connections.hold(HOST, { onWaiting })).rejects.toBeInstanceOf(HostProblem);
    down = false;
    const release = await connections.hold(HOST, { onWaiting });
    release();
    clock.advance(IDLE_MS + 1);
    await settle();
    const next = clock.now();
    const leave = await connections.hold(HOST, { onWaiting });
    leave();
    expect(onWaiting.mock.calls).toEqual([[first], [first], [first], [next]]);
  });

  it('is the reason a read could not reach the Host, until a read reaches it', async () => {
    let down = true;
    const { connections } = setup({ dialFails: () => down });
    const heard: string[] = [];
    connections.subscribeProblem((hostId) => heard.push(hostId));

    const failed = await connections.read(HOST, ls).catch((error: unknown) => error);

    expect(failed).toBeInstanceOf(HostProblem);
    expect(connections.problem(HOST.id)).toEqual({ kind: 'host-unreachable', detail: 'no route to the Host' });
    down = false;
    await connections.read(HOST, ls);
    expect(connections.problem(HOST.id)).toBeNull();
    expect(heard).toEqual([HOST.id, HOST.id]);
  });

  it('is told once when two readers meet the same fault', async () => {
    const { connections } = setup({ dialFails: () => true });
    const heard: string[] = [];
    connections.subscribeProblem((hostId) => heard.push(hostId));

    await Promise.all([connections.read(HOST, ls).catch(() => {}), connections.read(HOST, ls).catch(() => {})]);

    expect(heard).toEqual([HOST.id]);
  });

  it('keeps the kind of the fault, so the Attach can tell a refused sign-in from an unreachable Host', async () => {
    const { connections } = setup({ dialFails: () => true });
    const refused = Object.assign(new Error('auth'), { code: 'AUTH_FAILED' });
    const auth = createHostConnections({
      dial: () => Promise.reject(refused),
      store: { rememberFingerprint: () => Promise.resolve(), pruneSessionPlaces: () => Promise.resolve(), prunePhoneTabs: () => Promise.resolve() },
    });

    const failed = await auth.openConnection(HOST).catch((error: unknown) => error);

    expect(reasonForConnectFailure(failed).kind).toBe('authentication');
    expect(auth.problem(HOST.id)?.kind).toBe('authentication');
    expect(connections.problem(HOST.id)).toBeNull();
  });

  it('clears when the Host answers, even when it refuses the command', async () => {
    let down = true;
    const { connections } = setup({ dialFails: () => down });
    await connections.read(HOST, ls).catch(() => {});
    down = false;

    await connections.read(HOST, () => Promise.reject(new Error('tmux refused'))).catch(() => {});

    expect(connections.problem(HOST.id)).toBeNull();
  });
});


describe('the Host Server', () => {
  const CAPABLE =
    '{"hello":{"build":"muxify 7593671 1794697369","capabilities":["request","snapshot","topic-detail","ranked-session-paths","browser-tabs","board","bench-line"],"protocol":1},"id":0,"kind":"hello"}';
  const BARE = '{"hello":{"build":"muxify 1a2b3c4 1763100000","capabilities":[],"protocol":1},"id":0,"kind":"hello"}';

  it('starts when the Connection opens, with the probed muxify, and the Log names its build', async () => {
    const { links, logged, connections } = setup({ serverHello: CAPABLE });

    await connections.read(HOST, ls);
    await settle();
    await settle();

    expect(links[0]?.servers.map((channel) => channel.command)).toEqual(["'/usr/local/bin/muxify' server"]);
    expect(connections.hostServer(HOST.id)?.state()).toEqual({
      kind: 'live',
      build: 'muxify 7593671 1794697369',
      protocol: 1,
    });
    expect(logged).toContain('connections: Mac [c1]: Host Server: live in 0.0 s (find muxify 0.0, channel and hello 0.0): muxify 7593671 1794697369, protocol 1');
  });

  it('finds `muxify` once for each Connection', async () => {
    const { links, connections } = setup({ serverHello: CAPABLE });

    await connections.read(HOST, ls);
    await connections.read(HOST, ls);
    await settle();
    await settle();

    expect(links[0]?.execs.filter((command) => command === 'command -v muxify')).toHaveLength(1);
  });

  it('finds `muxify` again and starts on it after the install answers `installed` or `updated`', async () => {
    for (const line of ['installed abc 1', 'updated abc 1 -> def 2']) {
      const { links, connections } = setup({ channels: true, serverHello: CAPABLE });
      await connections.read(HOST, ls);
      await settle();
      await settle();
      const probes = () => links[0]?.execs.filter((command) => command === 'command -v muxify');
      expect(probes()).toHaveLength(1);

      links[0]!.channels[0]!.print(`${line}\n`);
      await settle();
      await settle();
      await settle();

      expect(probes()).toHaveLength(2);
      expect(links[0]?.servers).toHaveLength(2);
    }
  });

  it('keeps the found path after the install answers `current`', async () => {
    const { links, connections } = setup({ channels: true, serverHello: CAPABLE });
    await connections.read(HOST, ls);
    await settle();
    await settle();

    links[0]!.channels[0]!.print('current abc 1\n');
    await settle();
    await settle();

    expect(links[0]?.execs.filter((command) => command === 'command -v muxify')).toHaveLength(1);
    expect(links[0]?.servers).toHaveLength(1);
  });

  it('names the Sessions-only reason in the Log', async () => {
    const { logged, connections } = setup({ serverHello: BARE });

    await connections.read(HOST, ls);
    await settle();
    await settle();

    expect(connections.hostServer(HOST.id)?.state()).toMatchObject({ kind: 'sessions-only' });
    expect(logged).toContain(
      "connections: Mac [c1]: Host Server: Sessions only: the Host's muxify is too old (muxify 1a2b3c4 1763100000)",
    );
  });

  describe('a Sessions only that a later try can change, on a Connection an Attach holds', () => {
    /** An Attach holds the Connection, and its Host Server says no `hello`: Sessions only, "did not answer". */
    async function stuck() {
      let silent = true;
      const world = setup({ serverHello: CAPABLE, serverSilent: () => silent });
      await world.connections.openConnection(HOST);
      await settle();
      await settle();
      world.clock.advance(HELLO_TIMEOUT_MS);
      await settle();
      expect(world.connections.hostServer(HOST.id)?.state()).toEqual({ kind: 'sessions-only', reason: 'the Host Server did not answer' });
      silent = false;
      return world;
    }

    it('starts the Host Server again when the app comes back from the background', async () => {
      const { links, connections } = await stuck();

      connections.lifecycleChanged('background');
      connections.lifecycleChanged('active');
      await settle();
      await settle();

      expect(links).toHaveLength(1);
      expect(connections.listing(HOST.id)?.server).toMatchObject({ kind: 'live' });
    });

    it('starts the Host Server again on a screen read a minute after it gave up', async () => {
      const { clock, links, connections } = await stuck();

      await connections.read(HOST, ls);
      await settle();
      expect(connections.hostServer(HOST.id)?.state()).toMatchObject({ kind: 'sessions-only' });

      clock.advance(STOP_WINDOW_MS);
      await connections.read(HOST, ls);
      await settle();
      await settle();

      expect(links).toHaveLength(1);
      expect(connections.listing(HOST.id)?.server).toMatchObject({ kind: 'live' });
    });

    it('stays in Sessions only on a return when the Host’s muxify is too old', async () => {
      const { links, connections } = setup({ serverHello: BARE });
      await connections.openConnection(HOST);
      await settle();
      await settle();

      connections.lifecycleChanged('background');
      connections.lifecycleChanged('active');
      await settle();
      await settle();

      expect(links[0]?.servers).toHaveLength(1);
      expect(connections.hostServer(HOST.id)?.state()).toMatchObject({ kind: 'sessions-only', tooOld: 'host' });
    });
  });

  it('gives the Listing of the Host’s latest Connection, and says when it changes', async () => {
    const { faults, connections } = setup({ serverHello: CAPABLE });
    const heard: string[] = [];
    connections.subscribeListing((hostId) => heard.push(hostId));
    expect(connections.listing(HOST.id)).toBeNull();

    await connections.hold(HOST);
    await settle();
    await settle();
    expect(connections.listing(HOST.id)).toEqual({
      server: { kind: 'live', build: 'muxify 7593671 1794697369', protocol: 1 },
      received: null,
      doubt: expect.anything(),
    });
    expect(heard).toContain(HOST.id);

    faults.start('connection.drops');
    faults.stop('connection.drops');
    expect(connections.listing(HOST.id)?.server).toEqual({ kind: 'closed' });
    await connections.hold(HOST);
    await settle();
    await settle();
    expect(connections.listing(HOST.id)?.server.kind).toBe('live');
  });

  /** A Connection whose Host Server is live and subscribed to snapshots, and a way to push one. */
  async function subscribed(options: Parameters<typeof setup>[0]) {
    const context = setup({ serverHello: CAPABLE, ...options });
    await context.connections.hold(HOST);
    await settle();
    await settle();
    const server = context.links[0]!.servers[0]!;
    const subscription = server.frames.find((frame) =>
      (frame.request as { subscribe?: { snapshot?: unknown } } | undefined)?.subscribe?.snapshot !== undefined);
    const push = async (item: unknown) => {
      server.print(`${JSON.stringify({ id: subscription!.id, item, kind: 'item' })}\n`);
      await settle();
    };
    const dormantCard = (name: string) => ({ kind: 'dormant_session', id: `b-${name}`, name, sessions: [] });
    /** `windows` gives each live Session its Window ids, as a Host CLI that sends Windows does. */
    const snapshot = (live: string[], dormant: string[], windows?: string[][]) => ({
      sessions: live.map((name, index) => ({
        id: '$' + index, name, activity: 0, mark: null, topic: null,
        ...(windows === undefined ? {} : { windows: windows[index]!.map((id) => ({ id, index: 1, name: 'w', active: false, mark: null })) }),
      })),
      tags: [],
      pinned: dormant.slice(0, 1).map(dormantCard),
      unpinned: { kind: 'bench_line', above: [], below: dormant.slice(1).map(dormantCard) },
      no_topic: [],
    });
    return { ...context, push, snapshot };
  }

  it('sums up the connect once, when the first Listing comes, and names the Connection in its hello', async () => {
    const route = () => Promise.resolve({ path: 'relay' as const, relay: 'fra', latencyMs: 84.6 });
    const { clock, links, logged, push, snapshot } = await subscribed({
      tailscale: { waitMs: 100, dialMs: 800, route },
      dialTakes: 1_200,
    });

    clock.advance(1_500);
    await push(snapshot(['work'], []));
    await push(snapshot(['work', 'docs'], []));

    expect(logged.filter((line) => line.includes(': connect '))).toEqual([
      'connections: Mac [c1]: connect 2.7 s: tailscale 0.9, ssh 0.3, host-server start 0.0, topics 1.5',
    ]);
    expect(logged).toContain('connections: Mac [c1]: tailscale path relay fra, ping 85 ms');
    expect(links[0]!.servers[0]!.frames[0]).toMatchObject({ kind: 'hello', hello: { connection: 'c1' } });
  });

  it('prunes Session Places to the Sessions a snapshot names, live or Dormant, and only for a snapshot that reads', async () => {
    const { pruned, push, snapshot } = await subscribed({});
    const names = () => pruned.map(({ hostId, had }) => ({ hostId, had }));
    expect(names()).toEqual([]);

    await push({ broken: true });
    expect(names()).toEqual([]);

    await push(snapshot(['work', 'docs'], ['notes', 'logs']));
    expect(names()).toEqual([{ hostId: HOST.id, had: ['docs', 'logs', 'notes', 'work'] }]);

    // The same Sessions again, such as a new mark: nothing to prune.
    await push(snapshot(['work', 'docs'], ['notes', 'logs']));
    expect(pruned).toHaveLength(1);

    await push(snapshot(['work'], []));
    expect(names()).toEqual([
      { hostId: HOST.id, had: ['docs', 'logs', 'notes', 'work'] },
      { hostId: HOST.id, had: ['work'] },
    ]);
  });

  it('prunes Phone Tabs to the Windows of a snapshot that lists them for every live Session, and to no snapshot that does not', async () => {
    const { prunedWindows, push, snapshot } = await subscribed({});

    // A Host CLI that sends no Windows: a Window not named is not proven gone.
    await push(snapshot(['work'], []));
    expect(prunedWindows).toEqual([]);

    // One Session that does not say leaves every Window unknown.
    const partial = snapshot(['work', 'docs'], [], [['@1'], ['@2']]);
    delete (partial.sessions[1] as { windows?: unknown }).windows;
    await push(partial);
    expect(prunedWindows).toEqual([]);

    await push(snapshot(['work', 'docs'], [], [['@1', '@3'], ['@2']]));
    expect(prunedWindows.map(({ hostId, had }) => ({ hostId, had }))).toEqual([{ hostId: HOST.id, had: ['@1', '@2', '@3'] }]);

    // The same Windows again, such as a new mark, prunes again: a Web View on
    // a Phone Tab of a gone Window can have kept it since.
    await push(snapshot(['work', 'docs'], [], [['@1', '@3'], ['@2']]));
    expect(prunedWindows).toHaveLength(2);

    await push(snapshot(['work'], [], [['@1']]));
    expect(prunedWindows.map(({ had }) => had)).toEqual([['@1', '@2', '@3'], ['@1', '@2', '@3'], ['@1']]);
  });

  it('tries a prune that failed again on the next snapshot, with the same Sessions', async () => {
    let failing = true;
    const { pruned, logged, push, snapshot } = await subscribed({ pruneFails: () => failing });

    await push(snapshot(['work'], []));
    expect(pruned).toHaveLength(1);
    expect(logged.some((line) => line.includes('could not prune Session Places: the disk is full'))).toBe(true);

    failing = false;
    await push(snapshot(['work'], []));
    expect(pruned).toHaveLength(2);

    // It succeeded, so the same Sessions again write nothing.
    await push(snapshot(['work'], []));
    expect(pruned).toHaveLength(2);
  });

  it('prunes with the time the phone received the snapshot', async () => {
    const { clock, pruned, push, snapshot } = await subscribed({});
    clock.advance(5_000);
    const received = clock.now();

    await push(snapshot(['work'], []));

    expect(pruned.map(({ readAt }) => readAt)).toEqual([received]);
  });

  it('closes with its Connection, and a new Connection starts a new one', async () => {
    const { faults, links, connections } = setup({ serverHello: CAPABLE });
    await connections.read(HOST, ls);
    await settle();
    const first = connections.hostServer(HOST.id);

    faults.start('connection.drops');
    faults.stop('connection.drops');
    await connections.read(HOST, ls);
    await settle();

    expect(first?.state()).toEqual({ kind: 'closed' });
    expect(links[0]?.servers[0]?.closed).toBe(true);
    expect(links[1]?.servers).toHaveLength(1);
    expect(connections.hostServer(HOST.id)).not.toBe(first);
  });
  /** The requests the phone wrote on a Host Server channel, but for the Listing's subscription. */
  const requests = (channel: FakeChannel | undefined) =>
    channel?.frames.filter((frame) => frame.kind === 'request' && !('subscribe' in (frame.request as object))) ?? [];
  /** The Host Server answers a request with this `ok`. */
  const answer = (channel: FakeChannel, id: unknown, ok: unknown) => channel.print(`${JSON.stringify({ end: { ok }, id, kind: 'end' })}\n`);
  const RENAME = { command: { rename: { title: 'Fix login' } }, target: { topic: 't1' as TopicId }, request: newRequestId() };
  const RENAMED = { environment: { version: 2, command: { rename: { title: 'Fix login' } }, target: { topic: { id: 't1' } }, request: RENAME.request } };

  const CHAT = CAPABLE.replace('"request"', '"request","conversation","say-request","approvals"');
  const changed: KeyVerdict = { kind: 'changed', stored: 'old' };

  it('refuses a queued Say when the Attach closes without accepting the changed Host key', async () => {
    const { clock, links, connections } = setup({ serverHello: CHAT, verdict: changed });
    const outbox = createOutbox(HOST, clock);
    const lanes = outbox.attach({
      now: clock.now, clock, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {},
      onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {},
    });
    lanes.lost();
    const queued = outbox.send({
      kind: 'say', target: 'chat', via: hostDoor(connections, clock),
      say: { conversation: 'chat', text: 'held', request: newRequestId() },
    }).catch((error: unknown) => error);
    const attach = await connections.openConnection(HOST);
    expect(links[0].servers).toEqual([]);
    lanes.close();
    await attach.close();
    await settle();
    await settle();
    expect(links[0].servers).toEqual([]);
    await expect(queued).resolves.toMatchObject({ reason: { kind: 'host-key' } });
  });

  it('sends an Approval and a Say on the same Connection only after Host key acceptance', async () => {
    const { clock, links, connections } = setup({ serverHello: CHAT, verdict: changed });
    const attach = await connections.openConnection(HOST);
    const via = hostDoor(connections, clock);
    const outbox = createOutbox(HOST, clock);
    const answerApproval = () => outbox.send({
      kind: 'write', target: 'approval:a', via,
      write: { answer: { request: newRequestId(), approval: 'a', option: 'allow' } },
    });
    const say = () => outbox.send({
      kind: 'say', target: 'chat', via, say: { conversation: 'chat', text: 'go', request: newRequestId() },
    });
    const blocked = Promise.allSettled([answerApproval(), say()]);
    await settle();
    await settle();
    expect(links[0].servers).toEqual([]);
    expect(links[0].disconnected).toBe(false);
    expect(await blocked).toMatchObject([
      { status: 'rejected', reason: { reason: { kind: 'host-key' } } },
      { status: 'rejected', reason: { reason: { kind: 'host-key' } } },
    ]);

    attach.hostKeyAccepted?.();
    const sent = Promise.all([answerApproval(), say()]);
    await settle();
    await settle();
    expect(links).toHaveLength(1);
    const server = links[0].servers[0];
    const frames = requests(server);
    expect(frames.map((frame) => frame.request)).toEqual(expect.arrayContaining([
      { answer: expect.objectContaining({ approval: 'a', option: 'allow' }) },
      { say: expect.objectContaining({ conversation: 'chat', text: 'go' }) },
    ]));
    expect(frames).toHaveLength(2);
    for (const frame of frames) answer(server, frame.id, {});
    await expect(sent).resolves.toEqual([{}, {}]);
  });

  it('does not repeat a Say on a replacement Connection that presents a changed Host key', async () => {
    const options = { serverHello: CHAT, verdict: { kind: 'known' } as KeyVerdict };
    const { clock, links, connections, faults } = setup(options);
    const sent = createOutbox(HOST, clock).send({
      kind: 'say', target: 'chat', via: hostDoor(connections, clock),
      say: { conversation: 'chat', text: 'go', request: newRequestId() },
    }).catch((error: unknown) => error);
    await settle();
    await settle();
    expect(requests(links[0].servers[0])).toHaveLength(1);
    options.verdict = changed;
    faults.start('connection.drops');
    faults.stop('connection.drops');
    await settle();
    await settle();
    expect(links[1].servers).toEqual([]);
    await expect(sent).resolves.toMatchObject({
      name: 'WriteOutcomeUnknown', cause: { reason: { kind: 'host-key' } },
    });
  });

  it('runs a request on the Host Server of the Connection, and holds the Connection while it runs', async () => {
    const { clock, links, connections } = setup({ serverHello: CAPABLE });

    const asked = connections.onServer(HOST, (server) => server.request({ ping: {} }));
    await settle();
    await settle();
    const [ping] = requests(links[0]!.servers[0]);
    expect(ping).toMatchObject({ request: { ping: {} } });
    clock.advance(IDLE_MS);
    expect(links[0]?.disconnected).toBe(false);

    answer(links[0]!.servers[0]!, ping!.id, {});
    await expect(asked).resolves.toEqual({});
  });

  it('sends a write whose Connection broke before its end once more, with the same id, to the Host Server of a new Connection', async () => {
    const { faults, links, connections } = setup({ serverHello: CAPABLE });
    await connections.hold(HOST);
    await settle();
    await settle();

    const write = sendEnvironment(HOST, RENAME, () => {}, connections);
    await settle();
    expect(requests(links[0]!.servers[0]).map((frame) => frame.request)).toEqual([RENAMED]);

    faults.start('connection.drops');
    faults.stop('connection.drops');
    await settle();
    await settle();
    await settle();
    const [again] = requests(links[1]?.servers[0]);
    expect(again?.request).toEqual(RENAMED);
    answer(links[1]!.servers[0]!, again!.id, { changed: { topic_id: 't1' } });

    await expect(write).resolves.toEqual({ kind: 'answered', answer: { changed: { topic_id: 't1' } } });
    expect(links).toHaveLength(2);
  });

  it('sends a write whose Host Server stopped before its end once more, with the same id, to the one that starts again on the Connection', async () => {
    const { links, connections } = setup({ serverHello: CAPABLE });
    await connections.hold(HOST);
    await settle();
    await settle();

    const write = sendEnvironment(HOST, RENAME, () => {}, connections);
    await settle();
    links[0]!.servers[0]!.exit(1);
    await settle();
    await settle();
    await settle();
    const [again] = requests(links[0]!.servers[1]);
    expect(again?.request).toEqual(RENAMED);
    answer(links[0]!.servers[1]!, again!.id, { changed: { topic_id: 't1' } });

    await expect(write).resolves.toMatchObject({ kind: 'answered' });
    expect(links).toHaveLength(1);
  });

  it('is unsure when the next Host Server does not answer either', async () => {
    const { links, connections } = setup({ serverHello: CAPABLE });
    await connections.hold(HOST);
    await settle();
    await settle();

    const write = sendEnvironment(HOST, RENAME, () => {}, connections);
    const unsure = expect(write).rejects.toMatchObject({ name: 'WriteOutcomeUnknown', resent: true });
    await settle();
    links[0]!.servers[0]!.exit(1);
    await settle();
    await settle();
    await settle();
    links[0]!.servers[1]!.exit(1);
    await unsure;
    expect(requests(links[0]!.servers[1]).map((frame) => frame.request)).toEqual([RENAMED]);
    expect(links[0]!.servers).toHaveLength(3);
    expect(requests(links[0]!.servers[2])).toEqual([]);
  });

  it('fails before anything goes out when the Host has Sessions only', async () => {
    const { links, connections } = setup({ serverHello: BARE });
    await connections.hold(HOST);
    await settle();
    await settle();
    const use = jest.fn();

    await expect(connections.onServer(HOST, use)).rejects.toEqual(
      new Error("Topics are unavailable on Mac: the Host's muxify is too old (muxify 1a2b3c4 1763100000)."),
    );
    expect(use).not.toHaveBeenCalled();
    expect(requests(links[0]!.servers[0])).toEqual([]);
  });

  it('says in one sentence that the app is too old when the Host speaks only newer protocols', async () => {
    const newer = '{"hello":{"build":"muxify next","capabilities":["request","snapshot","topic-detail","ranked-session-paths","browser-tabs","board","bench-line"],"min_protocol":3,"protocol":3},"id":0,"kind":"hello"}';
    const { connections } = setup({ serverHello: newer });
    await connections.hold(HOST);
    await settle();
    await settle();

    await expect(connections.onServer(HOST, jest.fn())).rejects.toEqual(
      new Error("Topics are unavailable on Mac: Muxify Mobile is too old for the Host's muxify (muxify next). Update the app."),
    );
  });

  describe('after a return from the background', () => {
    const snapshotSubscriptions = (channel: FakeChannel) =>
      channel.frames.filter((frame) => (frame.request as { subscribe?: { snapshot?: unknown } } | undefined)?.subscribe?.snapshot !== undefined);
    const pings = (channel: FakeChannel) =>
      channel.frames.filter((frame) => (frame.request as { ping?: unknown } | undefined)?.ping !== undefined);
    const pushOn = async (channel: FakeChannel, subscription: Record<string, unknown>, item: unknown) => {
      channel.print(`${JSON.stringify({ id: subscription.id, item, kind: 'item' })}\n`);
      await settle();
    };
    const returnFromBackground = async (connections: ReturnType<typeof setup>['connections']) => {
      connections.lifecycleChanged('background');
      connections.lifecycleChanged('active');
      await settle();
    };

    it('keeps a screen’s Connection whose Host Server answers a ping, and reads the Listing again on it', async () => {
      const { clock, links, logged, connections, push, snapshot } = await subscribed({});
      await push(snapshot(['work'], []));
      const server = links[0]!.servers[0]!;
      clock.advance(5_000);
      const away = clock.now();

      connections.lifecycleChanged('background');
      expect(connections.listing(HOST.id)?.doubt).toEqual({ since: away, asked: null });
      expect(pings(server)).toEqual([]);
      // The channel pings on its own while idle; only the last ping is the return's.
      clock.advance(120_000);
      const idle = pings(server).length;
      connections.lifecycleChanged('active');
      await settle();
      expect(connections.listing(HOST.id)?.doubt).toEqual({ since: away, asked: away + 120_000 });
      expect(pings(server)).toHaveLength(idle + 1);
      expect(logged).toContain('connections: Mac [c1]: asking its Host Server after the return');
      answer(server, pings(server).at(-1)!.id, {});
      await settle();

      expect(links).toHaveLength(1);
      expect(links[0]!.disconnected).toBe(false);
      expect(logged).toContain('connections: Mac [c1]: its Host Server answered after the return in 0.0 s; reading the Listing again');
      expect(snapshotSubscriptions(server)).toHaveLength(2);
      expect(connections.listing(HOST.id)).toMatchObject({ doubt: { since: away }, received: { snapshot: { sessions: [{ name: 'work' }] } } });

      await pushOn(server, snapshotSubscriptions(server)[1]!, snapshot(['work', 'docs'], []));
      expect(connections.listing(HOST.id)).toMatchObject({
        doubt: null,
        received: { snapshot: { sessions: [{ name: 'work' }, { name: 'docs' }] } },
      });
    });

    it('keeps the doubt over a push of the subscription that ran before the background', async () => {
      const { links, connections, push, snapshot } = await subscribed({});
      await push(snapshot(['work'], []));
      const server = links[0]!.servers[0]!;

      await returnFromBackground(connections);
      await pushOn(server, snapshotSubscriptions(server)[0]!, snapshot(['work', 'old'], []));

      expect(connections.listing(HOST.id)).toMatchObject({
        doubt: expect.objectContaining({ since: expect.any(Number) }),
        received: { snapshot: { sessions: [{ name: 'work' }, { name: 'old' }] } },
      });
    });

    it('drops a screen’s Connection whose Host Server does not answer the ping in time', async () => {
      const { clock, links, logged, connections } = await subscribed({});

      await returnFromBackground(connections);
      clock.advance(EXEC_DEADLINE_MS - 1);
      await settle();
      expect(links[0]!.disconnected).toBe(false);
      clock.advance(1);
      await settle();

      expect(links[0]!.disconnected).toBe(true);
      expect(logged).toContain('connections: Mac [c1]: closed (its Host Server did not answer after the app came back from the background)');
    });

    it('reads the Listing again on a Connection an Attach holds, and leaves the link to the Attach', async () => {
      const { links, connections } = setup({ serverHello: CAPABLE });
      await connections.openConnection(HOST);
      await settle();
      await settle();
      const server = links[0]!.servers[0]!;

      await returnFromBackground(connections);

      expect(pings(server)).toEqual([]);
      expect(snapshotSubscriptions(server)).toHaveLength(2);
      expect(links[0]!.disconnected).toBe(false);
    });
  });
});
