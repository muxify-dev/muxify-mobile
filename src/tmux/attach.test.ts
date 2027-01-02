import { lastTopic, type TopicDetail, type TopicRead } from '@/topics/topic-detail';
import type { SessionId, TopicId } from '@/topics/environment';
import { createLog } from '@/diagnostics/log';
import { createTestClock, type TestClock } from '@/lib/test-clock';
import { MissingCredentialError } from '@/ssh/failures';
import { EXEC_DEADLINE_MS } from '@/ssh/host-connections';
import { createLinkFaults } from '@/ssh/link-faults/link-faults';
import { withLinkFaults } from '@/ssh/link-faults/with-link-faults';
import type { KeyVerdict } from '@/ssh/host-key';
import type { Host, Place } from '@/storage/records';
import type { HostStore } from '@/storage/store';

import { attachmentUpload } from '@/ssh/host-upload';
import { createComposers, type Composers } from '@/composer/composers';
import type { AttachmentFile, Upload } from '@/composer/types';
import { fakeHostServer } from '@/test-support/fake-host-server';

import {
  openAttach,
  SELECTION_READ_FAILED,
  type Attach,
  type AttachOptions,
  type AttachState,
  type HostConnection,
} from './attach';
import { showWindow } from './show-window';
import { linkNotice } from './link-watch';
import { createAttachHolder, type AttachRequest } from './attach-holder';
import { GRID_SETTLE_MS } from './client-sizing';
import type { PaneColours } from './commands';
import type { PaneSurface } from './pane-view';
import type { ControlChannel, ControlChannelEvents, TmuxTransport } from './transport';
import type { Grid } from './tmux-client';

const HOST: Host = {
  id: 'host-1',
  displayName: 'Dev Host',
  address: '10.0.0.2',
  port: 22,
  identityId: 'identity-1',
};

const GRID: Grid = { cols: 49, rows: 41 };
const PHONE = { width: 390, height: 780 };

/** Lets every queued promise run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
}

type Block = string[] | { error: string };

/** A line as tmux reads it: the arguments of each command, unquoted. */
function commandsOf(line: string): string[][] {
  const commands: string[][] = [[]];
  let at = 0;
  while (at < line.length) {
    const quote = line[at];
    if (quote === ' ') {
      at += 1;
    } else if (quote === "'") {
      const close = line.indexOf("'", at + 1);
      commands[commands.length - 1].push(line.slice(at + 1, close));
      at = close + 1;
    } else if (quote === '"') {
      let word = '';
      for (at += 1; line[at] !== '"'; at += 1) {
        if (line[at] !== '\\') word += line[at];
        else if (/^[0-7]{3}/.test(line.slice(at + 1, at + 4))) {
          word += String.fromCharCode(parseInt(line.slice(at + 1, at + 4), 8));
          at += 3;
        } else word += line[(at += 1)];
      }
      commands[commands.length - 1].push(word);
      at += 1;
    } else {
      const space = line.indexOf(' ', at);
      const word = line.slice(at, space < 0 ? line.length : space);
      if (word === ';') commands.push([]);
      else commands[commands.length - 1].push(word);
      at += word.length;
    }
  }
  return commands;
}

/**
 * The part of a tmux server that typed input meets, which every link to the
 * server shares: what each Pane was typed, its buffers, and the Seq it keeps.
 * It answers the Batch line with the blocks that tmux 3.8 was measured to
 * answer with.
 */
function fakeServer() {
  let pid = 100;
  let program = 'zsh';
  const panes = new Map([
    ['%0', { pid: 200, ack: 0, typed: [] as string[] }],
    ['%2', { pid: 201, ack: 0, typed: [] as string[] }],
    ['%3', { pid: 202, ack: 0, typed: [] as string[] }],
  ]);
  const buffers = new Map<string, string>();
  const mark = (paneId: string): string => {
    const pane = panes.get(paneId);
    return pane ? `<mark>${pane.ack || ''}:${pid}:${pane.pid}:${program}` : `<mark>:${pid}::`;
  };
  /** Runs one command of the commands that `if-shell` was given. */
  const type = (pane: { typed: string[] }, [verb, ...args]: string[]): void => {
    if (verb === 'send-keys') {
      pane.typed.push(
        args[2] === '-H' ? String.fromCharCode(...args.slice(3).map((byte) => parseInt(byte, 16))) : `<${args[2]}>`,
      );
    } else if (verb === 'paste-buffer') {
      const name = args[args.indexOf('-b') + 1];
      pane.typed.push(buffers.get(name) ?? '');
      buffers.delete(name);
    } else if (verb === 'delete-buffer') {
      buffers.delete(args[1]);
    } else if (verb === 'clear-history') {
      pane.typed.push('<clear-history>');
    }
  };

  return {
    /** What a Pane was typed, in order. A named key is `<Enter>`, a paste its text. */
    typed: (paneId = '%0') => panes.get(paneId)?.typed.join('') ?? null,
    /** The names of the buffers that tmux keeps. */
    buffers: () => [...buffers.keys()],
    pid: () => pid,
    /** The server ends and another starts, with a new Pane under the same id. */
    restart(): void {
      pid += 1;
      panes.clear();
      buffers.clear();
      panes.set('%0', { pid: 300, ack: 0, typed: [] });
    },
    /** `respawn-pane -k`: another process in the same Pane, which keeps its options. */
    respawn(paneId = '%0'): void {
      const pane = panes.get(paneId);
      if (pane) pane.pid += 1;
    },
    runs: (next: string) => {
      program = next;
    },
    /** The reply blocks of a line that is about typed input, or null for any other line. */
    answer(line: string): Block[] | null {
      if (line.includes('#{version}')) return [[`<host>3.8 ${pid}`]];
      const read = /^'display-message' '-p' '-t' '(%\d+)' '<mark>#\{@muxify-in-/.exec(line);
      if (read) return [[mark(read[1])]];
      const [[verb, ...args], ...rest] = commandsOf(line);
      if (verb === 'set-buffer') {
        const name = args[1];
        buffers.set(name, (args.includes('-a') ? (buffers.get(name) ?? '') : '') + args.at(-1));
        return [[]];
      }
      if (verb !== 'if-shell') return null;
      const [, , paneId, condition, then, otherwise] = args;
      const seq = Number(/,(\d+)\}$/.exec(condition)?.[1]);
      const pane = panes.get(paneId);
      const last: Block[] = rest.length > 0 ? [[mark(paneId)]] : [];
      if (!pane) return [[], { error: `can't find pane: ${paneId}` }, ...last];
      if (pane.ack >= seq) {
        const copy = otherwise === undefined ? [] : commandsOf(otherwise);
        for (const command of copy) type(pane, command);
        return [[], ...copy.map((): Block => []), ...last];
      }
      const typing = commandsOf(then);
      for (const command of typing) type(pane, command);
      pane.ack = seq;
      return [[], ...typing.map((): Block => []), ...last.map((): Block => [mark(paneId)])];
    },
  };
}

/**
 * The Sessions of a server as a split or a New Window meets them: the Op each
 * keeps and the Pane that Op made, and every verb that ran. Every link to the
 * server shares it. The first Pane a verb makes is %2, then %3.
 */
function fakeSessions(serverPid = () => 100) {
  const ops = new Map<string, number>();
  /** The Pane each Session's last Op made, which only a guarded line records. */
  const recorded = new Map<string, string>();
  /** The active Pane of each Session: %0 until a verb makes another. */
  const active = new Map<string, string>();
  const gone = new Set<string>();
  const ran: string[] = [];
  let refusing: string | null = null;
  let made = 1;
  const nameOf = (target: string) => target.replace(/:$/, '');
  const read = (target: string): Block =>
    gone.has(nameOf(target))
      ? { error: `can't find session: ${nameOf(target)}` }
      : [`<op>${serverPid()}:${ops.get(nameOf(target)) ?? ''}:${recorded.get(nameOf(target)) ?? ''}:${active.get(nameOf(target)) ?? '%0'}`];
  /** Runs `<verb> ; set-option ; set-option -F`, and stops at a verb that fails, as tmux does. */
  const runVerb = ([verb, ...args]: string[], [, , target, , op]: string[], recordsPane: boolean): Block[] => {
    if (refusing) return [{ error: refusing }];
    ran.push(`${verb} ${args.join(' ')}`);
    ops.set(nameOf(target), Number(op));
    made += 1;
    active.set(nameOf(target), `%${made}`);
    if (!recordsPane) return [[], []];
    recorded.set(nameOf(target), `%${made}`);
    return [[], [], []];
  };
  return {
    /** Each verb that ran, as `split-window -h -t work:`. */
    ran,
    end: (session: string) => gone.add(session),
    /** A new server, whose Sessions have no Op. */
    restart: () => {
      ops.clear();
      recorded.clear();
      active.clear();
      gone.clear();
    },
    refuse: (error: string | null) => {
      refusing = error;
    },
    /** The reply blocks of a line about a Session verb, or null for any other line. */
    answer(line: string): Block[] | null {
      const commands = commandsOf(line);
      const [first] = commands;
      if (first[0] === 'display-message' && first.at(-1)?.includes('@muxify-op-')) return [read(first[3])];
      if (first[0] === 'split-window' || first[0] === 'new-window') {
        const blocks = runVerb(first, commands[1], false);
        // An error of a command of the line itself stops the rest of the line.
        return refusing ? blocks : [...blocks, read(commands[2][3])];
      }
      if (first[0] !== 'if-shell' || !first[3].endsWith(':')) return null;
      const [, , , target, condition, then] = first;
      if (gone.has(nameOf(target))) return [{ error: `can't find session: ${nameOf(target)}` }];
      const op = Number(/,(\d+)\}$/.exec(condition)?.[1]);
      if ((ops.get(nameOf(target)) ?? 0) >= op) return [[], read(target)];
      const [verb, record] = commandsOf(then);
      const blocks = runVerb(verb, record, true);
      return [[], ...blocks, read(target)];
    },
  };
}

/**
 * A tmux that answers the control protocol, driven line by line from the test.
 *
 * Below the transport seam, so nothing here is asserted for its own sake: it
 * exists so the Attach can be fed exactly what a real tmux sends.
 */
function fakeHost(server?: ReturnType<typeof fakeServer>, sessions = fakeSessions()) {
  const commands: string[] = [];
  let events: ControlChannelEvents | null = null;
  let channelOpen = false;
  let attachCommand = '';
  let replies = 0;
  /** What `list-windows`, `list-panes` and the rest answer with. */
  const answers = new Map<string, string[] | ((command: string) => string[])>([
    [
      'list-windows',
      ['@0\t0\t1\t2\t0\tshell\tzsh'],
    ],
    ['list-panes', (command) => command.includes("'-s'")
      ? ['%0', '%5']
      : ['0\t%0\tzsh\t1\t/home/user\tb25d,49x41,0,0,0']],
    ['list-sessions', ['work\t1']],
    ['display-message', (command) => command.includes('#{client_name}')
      ? ['client-1']
      : ['0\t0\t0\t100\t49\t41\t0\t1\t1']],
    // The phone's own control Client: tmux lists the Client that asks.
    ['list-clients', ['client-1\t1\tattached,focused,control-mode,UTF-8']],
  ]);
  /** Commands the Host refuses, by their first word. */
  const refusing = new Set<string>();
  /** Lines still reach the server, and nothing comes back: the link is dying. */
  let mute = false;
  const held = new Set<string>();
  const queued: string[] = [];

  const transport: TmuxTransport = {
    exec: () => Promise.reject(new Error('the Control Connection does not exec')),
    openTerminal: () => Promise.reject(new Error('not in this test')),
    openControl(command, channelEvents): Promise<ControlChannel> {
      attachCommand = command;
      events = channelEvents;
      channelOpen = true;
      return Promise.resolve({
        write: (bytes) => {
          for (const line of new TextDecoder().decode(bytes).split('\n')) {
            if (line.trim() === '') continue;
            commands.push(line);
            if (line.includes(" ; 'capture-pane'") && line.includes('<pane-state>')) {
              for (const command of line.split(' ; ')) answer(command);
            } else answer(line);
          }
        },
        isOpen: () => channelOpen,
        close: async () => {
          channelOpen = false;
        },
      });
    },
  };

  function say(text: string): void {
    events?.onData(new TextEncoder().encode(text).buffer as ArrayBuffer);
  }

  function answer(line: string): void {
    if (held.has(verbOf(line)) || queued.length > 0) { queued.push(line); return; }
    const end = /^'display-message' '-p' '(muxify-chain-end-\d+)'$/.exec(line);
    const blocks = end ? [[end[1]]] : (sessions.answer(line) ?? server?.answer(line));
    if (blocks) {
      for (const block of mute ? [] : blocks) {
        replies += 1;
        say(
          Array.isArray(block)
            ? `%begin 1 ${replies} 1\n${block.map((each) => `${each}\n`).join('')}%end 1 ${replies} 1\n`
            : `%begin 1 ${replies} 1\n${block.error}\n%error 1 ${replies} 1\n`,
        );
      }
      return;
    }
    if (mute) return;
    replies += 1;
    const verb = verbOf(line);
    if (refusing.has(verb)) {
      say(`%begin 1 ${replies} 1\nthe Host refused ${verb}\n%error 1 ${replies} 1\n`);
      return;
    }
    const answer = answers.get(verb) ?? [];
    const lines = typeof answer === 'function' ? answer(line) : answer;
    // tmux prints a format's literal text as it is: a read's tag starts each line.
    const format = commandsOf(line)[0].at(-1) ?? '';
    const literal = format.includes('#{') ? format.split('#{')[0] : '';
    say(`%begin 1 ${replies} 1\n${lines.map((each) => `${literal}${each}\n`).join('')}%end 1 ${replies} 1\n`);
  }

  return {
    transport,
    commands,
    sessions,
    hold: (verb: string) => held.add(verb),
    mute: () => {
      mute = true;
    },
    release: (verb?: string) => {
      if (verb) held.delete(verb);
      else held.clear();
      queued.splice(0).forEach(answer);
    },
    get attachCommand() {
      return attachCommand;
    },
    get channelOpen() {
      return channelOpen;
    },
    /** The `%begin`/`%end` pair tmux answers the attach with. */
    accept: () => say('%begin 1 1 0\n%end 1 1 0\n'),
    /** tmux refusing the attach, in its own words. */
    refuse: (message: string) => say(`%begin 1 1 1\n${message}\n%error 1 1 1\n`),
    notify: (text: string) => say(`${text}\n`),
    /** tmux letting go: the Session was killed, or the server went. */
    exit: (reason: string) => say(`%exit ${reason}\n`),
    /** The link underneath disappearing. */
    drop(): void {
      channelOpen = false;
      events?.onClosed(undefined);
    },
    /** The socket dying while the app is suspended, unheard. */
    dieQuietly(): void {
      channelOpen = false;
    },
    refuseCommand: (verb: string) => refusing.add(verb),
    /** What a command answers with, for a Window shaped differently. */
    answering: (verb: string, lines: string[] | ((command: string) => string[])) => answers.set(verb, lines),
    verbs: () => commands.map(verbOf),
  };
}

/** Pane output arriving every 2 s for `ms` of fake time, as a slow link brings a backlog. */
async function outputFor(kit: ReturnType<typeof attachOn>, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 2000) {
    kit.clock.advance(2000);
    kit.hosts[0].notify('%output %0 more');
    await settle();
  }
}

/** The tmux command a rendered Control Command line runs, without its quoting. */
function verbOf(line: string): string {
  return (line.split(' ')[0] ?? '').replace(/'/g, '');
}

function fakeStore() {
  const wrote: string[] = [];
  const places: Place[] = [];
  const opened: string[] = [];
  let saved = HOST;
  const store: HostStore = {
    load: () =>
      Promise.resolve({
        hosts: [saved],
        identities: [],
        fingerprints: [],
        recentSessions: [],
        lastPlace: null,
        lastOpened: null,
        places: [],
        phoneTabs: [],
        pageTitles: [],
        listings: [],
      }),
    saveHost: () => Promise.reject(new Error('not used here')),
    removeHost: () => Promise.resolve(),
    reorderHosts: () => Promise.resolve(),
    setHostDisabled: () => Promise.resolve(),
    setHostHidden: () => Promise.resolve(),
    credentialFor: () => Promise.resolve('secret'),
    rememberFingerprint: (hostId, value) => {
      wrote.push(`fingerprint ${hostId} ${value}`);
      return Promise.resolve();
    },
    fingerprintFor: () => Promise.resolve(undefined),
    rememberSession: (hostId, name) => {
      wrote.push(`session ${hostId} ${name}`);
      return Promise.resolve();
    },
    recentSessionsFor: () => Promise.resolve([]),
    rememberLastPlace: ({ hostId, session, topicId }) => {
      wrote.push(`last place ${hostId} ${session} ${topicId ?? 'no Topic'}`);
      return Promise.resolve();
    },
    forgetLastPlace: () => Promise.resolve(),
    rememberLastOpened: ({ hostId, owner, session }) => {
      opened.push(`${hostId} ${owner.kind === 'topic' ? `Topic ${owner.topicId}` : `Session ${owner.session}`} in ${session}`);
      return Promise.resolve();
    },
    lastOpened: () => null,
    subscribeLastOpened: () => () => {},
    placeFor: () => Promise.resolve(null),
    rememberPlace: (place) => {
      places.push(place);
      return Promise.resolve();
    },
    pruneSessionPlaces: () => Promise.resolve(),
    phoneTabsFor: () => Promise.resolve([]),
    rememberPhoneTab: () => Promise.resolve(),
    identifyPhoneTab: () => Promise.resolve(),
    forgetPhoneTab: () => Promise.resolve(),
    prunePhoneTabs: () => Promise.resolve(),
    listingFor: () => Promise.resolve(null),
    saveListing: () => Promise.resolve(),
    pageTitlesFor: () => Promise.resolve(new Map()),
    rememberPageTitle: () => Promise.resolve(),
    pageRecords: () => null,
    subscribePageRecords: () => () => {},
  };
  /** The Host as Edit Host saves it. */
  const edit = (host: Host) => {
    saved = host;
  };
  return { store, wrote, places, opened, edit };
}

/**
 * An Attach against a tmux the test drives, with the Surface already reporting.
 *
 * `hosts` is a list because a replacement opens a *new* link: each connect
 * takes the next one, so a reconnect can be given a Host that behaves
 * differently from the one that dropped.
 */
function attachOn(
  options: {
    hosts?: ReturnType<typeof fakeHost>[];
    failLink?: () => unknown;
    sessionName?: string;
    topicId?: string;
    restore?: Place;
    recordSessionVisit?: AttachOptions['recordSessionVisit'];
    followTopic?: AttachOptions['followTopic'];
    markPanesRead?: AttachOptions['markPanesRead'];
    onHostServerChange?: AttachOptions['onHostServerChange'];
    zoomed?: boolean;
    upload?: Upload;
    colours?: PaneColours;
    verdict?: KeyVerdict;
    fingerprint?: string;
    hostKeyAccepted?: () => void;
    keyboard?: AttachOptions['keyboard'];
    host?: Host;
    composers?: Composers;
  } = {},
) {
  const hosts = options.hosts ?? [fakeHost()];
  const { store, wrote, places, opened: lastOpened, edit } = fakeStore();
  /** The Host record each connect was opened with. */
  const dialled: Host[] = [];
  const clock = createTestClock();
  const seen: AttachState[] = [];
  const opened: ReturnType<typeof fakeHost>[] = [];
  /** How the Attach let each Connection go: given back, or discarded. */
  const letGo: ('close' | 'discard')[] = [];
  /** What the Attach asked to run when a screen finds its Connection slow. */
  const suspects: (() => void)[] = [];
  const log = createLog({ clock });

  let next = 0;
  const attach = openAttach({
    host: options.host ?? HOST,
    composers: options.composers ?? createComposers(),
    keyboard: options.keyboard,
    destination: { sessionName: options.sessionName ?? 'work', topic: options.topicId ? { id: options.topicId as TopicId, seed: null } : null,
      restore: options.restore },
    zoomed: options.zoomed ?? true,
    colours: options.colours,
    followTopic: options.followTopic,
    recordSessionVisit: options.recordSessionVisit,
    markPanesRead: options.markPanesRead,
    onHostServerChange: options.onHostServerChange,
    store,
    clock,
    log,
    openConnection: (record, progress): Promise<HostConnection> => {
      dialled.push(record);
      progress?.('signing-in');
      const failure = options.failLink?.();
      if (failure) return Promise.reject(failure);
      const host = hosts[Math.min(next, hosts.length - 1)];
      next += 1;
      opened.push(host);
      return Promise.resolve({
        transport: host.transport,
        fingerprint: options.fingerprint ?? 'SHA256:abcdef',
        verdict: options.verdict ?? { kind: 'first-sight' },
        hostKeyAccepted: options.hostKeyAccepted,
        upload: options.upload,
        close: () => {
          letGo.push('close');
          return Promise.resolve();
        },
        discard: () => {
          letGo.push('discard');
          return Promise.resolve();
        },
        suspected: (check) => {
          suspects.push(check);
          return () => {};
        },
      });
    },
  });

  attach.subscribe((state) => seen.push(state));

  return {
    attach,
    hosts,
    opened,
    letGo,
    suspects,
    store,
    wrote,
    places,
    /** Each Last Opened that the Attach wrote, in order. */
    lastOpened,
    edit,
    dialled,
    clock,
    seen,
    phases: () => seen.map((state) => state.phase.kind),
    /** What was written to the Log, as `tag: text`. */
    said: () => log.entries().map((entry) => `${entry.tag}: ${entry.text}`),
  };
}

/**
 * The `topic` subscriptions an Attach holds, as the Host Server would hold
 * them. With `answer`, each one hears it at once, as its first item.
 */
function topicFeeds(answer?: TopicRead) {
  const held: { topicId: TopicId; onRead: (read: TopicRead) => void; stopped: boolean }[] = [];
  const follow = (_hostId: string, topicId: TopicId, onRead: (read: TopicRead) => void) => {
    const entry = { topicId, onRead, stopped: false };
    held.push(entry);
    if (answer) onRead(answer);
    return () => { entry.stopped = true; };
  };
  return {
    held,
    follow,
    /** The subscriptions not yet ended. */
    live: () => held.filter((entry) => !entry.stopped),
  };
}

/** Everything up to and including a connected phase, on the first Host. */
async function connected(kit: ReturnType<typeof attachOn>, at = 0): Promise<void> {
  kit.attach.containerLaidOut(PHONE);
  kit.attach.windowGridReported(GRID, PHONE);
  kit.clock.advance(GRID_SETTLE_MS * 2);
  await settle();
  kit.hosts[at].accept();
  await settle();
}

function fakeSurface(): PaneSurface & { written: Uint8Array[] } {
  const written: Uint8Array[] = [];
  return {
    written,
    write: (bytes) => written.push(bytes),
    showSelection: () => {},
    endSelection: () => {},
    followSelectionPress: () => {},
    linkAt: () => Promise.resolve(null),
  };
}

/** Whether the last DECTCEM a Surface got left its cursor shown, or null for none. */
function lastCursor(written: Uint8Array[]): 'shown' | 'hidden' | null {
  const text = written.map((each) => new TextDecoder().decode(each)).join('');
  const at = Math.max(text.lastIndexOf('\u001b[?25h'), text.lastIndexOf('\u001b[?25l'));
  if (at < 0) return null;
  return text.startsWith('\u001b[?25h', at) ? 'shown' : 'hidden';
}

/** A Surface for %0, painted. */
async function painted(kit: ReturnType<typeof attachOn>) {
  const surface = fakeSurface();
  kit.attach.surfaceForPane('%0', surface);
  kit.attach.paneGridReported('%0', GRID);
  kit.clock.advance(1000);
  await settle();
  return surface;
}

describe('whether keys reach the active Pane', () => {
  it('waits while it connects, through each step, and opens once connected', async () => {
    const kit = attachOn();
    expect(kit.attach.state().typing).toEqual({ kind: 'waiting', for: 'connecting' });

    await connected(kit);

    expect(kit.attach.state().typing).toEqual({ kind: 'open' });
    const steps = kit.seen.map((state) => state.step).filter((step, at, all) => step !== all[at - 1]);
    expect(steps).toEqual(['connecting', 'signing-in', 'attaching']);
  });

  it('waits while a Session switch is in progress, and opens when it ends', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].hold('switch-client');

    const switching = kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();
    expect(kit.attach.state().typing).toEqual({ kind: 'waiting', for: 'switching' });

    kit.hosts[0].release();
    await switching;
    expect(kit.attach.state().typing).toEqual({ kind: 'open' });
  });

  it('saves only the real fingerprint when the user accepts a Link Fault', async () => {
    const clock = createTestClock();
    const faults = createLinkFaults(clock);
    faults.start('connection.key-changed');
    const dial = withLinkFaults(async () => ({
      fingerprint: 'SHA256:real', verdict: { kind: 'known' }, transport: fakeHost().transport,
      isConnected: () => true, disconnect: async () => {},
    }), faults, clock);
    const { verdict, fingerprint } = await dial(HOST, () => {});
    const kit = attachOn({ verdict, fingerprint });
    await connected(kit);
    expect(kit.attach.state().typing).toEqual({ kind: 'waiting', for: 'host-key' });
    expect(kit.wrote.filter(line => line.startsWith('fingerprint'))).toEqual([]);
    await kit.attach.acceptHostKey();
    expect(kit.wrote.filter(line => line.startsWith('fingerprint'))).toEqual(['fingerprint host-1 SHA256:real']);
  });

  it('stays closed on a changed Host key until the user accepts it', async () => {
    const hostKeyAccepted = jest.fn();
    const kit = attachOn({ verdict: { kind: 'changed', stored: 'SHA256:old' }, hostKeyAccepted });
    await connected(kit);
    expect(kit.attach.state().typing).toEqual({ kind: 'waiting', for: 'host-key' });
    expect(hostKeyAccepted).not.toHaveBeenCalled();

    await kit.attach.acceptHostKey();
    expect(hostKeyAccepted).toHaveBeenCalledTimes(1);

    expect(kit.attach.state().typing).toEqual({ kind: 'open' });
    expect(kit.wrote).toContain('fingerprint host-1 SHA256:abcdef');
  });

  it.each(['host-key', 'switching'] as const)('refuses picks and program gestures while waiting for %s', async (reason) => {
    const host = fakeHost(fakeServer());
    const layout = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    host.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${layout}`,
      `1\t%2\tzsh\t0\t/home/user\t${layout}`,
    ]);
    host.answering('display-message', ['0\t0\t1\t0\t49\t41\t1\t1\t1']);
    const kit = attachOn({ hosts: [host], verdict: reason === 'host-key' ? { kind: 'changed', stored: 'old' } : undefined });
    await connected(kit);
    await painted(kit);
    const { attach } = kit;
    host.hold('switch-client');
    const switching = reason === 'switching' ? attach.switchSession({ sessionName: 'play', topic: null }) : null;
    await settle();
    expect(attach.state().typing).toEqual({ kind: 'waiting', for: reason });
    if (reason === 'host-key') expect(host.verbs()).not.toContain('resize-pane');

    attach.view('%0').scroll(5, GRID);
    attach.view('%0').click(4, 5);
    attach.selectPaneToward('down');
    const moved = attach.selectPane('%2');
    const pick = expect(attach.selectWindow('@3')).resolves.toBe(reason);
    await settle();
    host.release();
    await switching;
    await pick;
    expect(moved).toBe(reason);
    expect(attach.state().topology.activePane?.id).toBe('%0');
    expect(host.verbs()).not.toContain('select-pane');
    if (reason === 'host-key') expect(host.verbs()).not.toContain('resize-pane');
    expect(host.commands.join('\n')).not.toContain("'select-window' '-t'");
    expect(host.verbs()).not.toContain('if-shell');

    if (reason === 'host-key') await attach.acceptHostKey();
    await settle();
    expect(host.verbs()).not.toContain('if-shell');
    attach.view('%0').scroll(5, GRID);
    await settle();
    expect(host.verbs()).toContain('if-shell');
    if (reason === 'host-key') expect(host.verbs()).toContain('resize-pane');
    expect(attach.selectPane('%2')).toBe('now');
  });

  it('refuses Split, New Window and Paste before the user accepts a changed Host key', async () => {
    const host = fakeHost(fakeServer());
    const kit = attachOn({ hosts: [host], verdict: { kind: 'changed', stored: 'old' } });
    await connected(kit);
    const fate = jest.fn();
    await kit.attach.split('down', fate);
    await kit.attach.newWindow(fate);
    expect(fate.mock.calls).toEqual([
      [{ kind: 'dropped', reason: 'the Host key changed' }],
      [{ kind: 'dropped', reason: 'the Host key changed' }],
    ]);
    await expect(kit.attach.paste({ kind: 'text', text: 'hello' }, async () => true)).rejects.toThrow('Connection changed');
    kit.attach.composer.edit('%0', 'kept');
    await kit.attach.composer.send('%0');
    expect(kit.attach.composer.draft('%0').text).toBe('kept');
    await kit.attach.acceptHostKey();
    await settle();
    expect(host.sessions.ran).toEqual([]);
  });

  it('keeps the Scrollback available before the user accepts a changed Host key', async () => {
    const kit = attachOn({ verdict: { kind: 'changed', stored: 'old' } });
    await connected(kit);
    await painted(kit);
    kit.attach.view('%0').scroll(5, GRID);
    await settle();
    expect(kit.attach.state().scrolled?.back).toBe(5);
  });

  it('keeps keys from the lost link off a Host with a changed key until the user accepts it', async () => {
    const server = fakeServer();
    const hosts = [fakeHost(server), fakeHost(server)];
    const options: Parameters<typeof attachOn>[0] = { hosts };
    const kit = attachOn(options);
    await connected(kit);
    await painted(kit);
    hosts[0].hold('if-shell');
    kit.attach.view('%0').type(new TextEncoder().encode('held'));
    await settle();
    options.verdict = { kind: 'changed', stored: 'old' };
    hosts[0].drop();
    await settle();
    hosts[1].accept();
    await settle();
    expect(server.typed()).toBe('');
    kit.attach.view('%0').press('Enter');
    await expect(kit.attach.switchSession({ sessionName: 'play', topic: null })).rejects.toThrow('Host key');
    await kit.attach.acceptHostKey();
    await settle();
    expect(server.typed()).toBe('held');
  });

  it('waits for the link at once and never stops while it reconnects', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].drop();
    await settle();

    const kinds = kit.seen.map((state) => state.typing.kind).filter((kind, at, all) => kind !== all[at - 1]);
    expect(kinds).toEqual(['waiting', 'open', 'waiting']);
    expect(kit.attach.state().typing).toEqual({ kind: 'waiting', for: 'reconnecting' });
    const steps = kit.seen.map((state) => state.step).filter((step, at, all) => step !== all[at - 1]);
    expect(steps).toEqual(['connecting', 'signing-in', 'attaching', 'connecting', 'signing-in', 'attaching']);
  });

  it('dials the Host as it is saved now, so a retry after Edit Host has the edit', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    kit.edit({ ...HOST, address: '10.0.0.9' });

    kit.hosts[0].drop();
    await settle();

    expect(kit.dialled.map((host) => host.address)).toEqual(['10.0.0.2', '10.0.0.9']);
  });
});

describe('the keyboard the user wants', () => {
  const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
  /** A Window with %0 active and %2 beside it, on a server that types into both. */
  async function split() {
    const server = fakeServer();
    const host = fakeHost(server);
    host.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [host] });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface(), { cols: 49, rows: 20 });
    kit.attach.surfaceForPane('%2', fakeSurface(), { cols: 49, rows: 20 });
    await settle();
    return { kit, server };
  }
  const type = (kit: ReturnType<typeof attachOn>, paneId: string, text: string) =>
    kit.attach.view(paneId).type(new TextEncoder().encode(text));

  it('starts on the open, and only the user raises or dismisses it', async () => {
    const kit = attachOn();
    await connected(kit);
    expect(kit.attach.state().keyboard).toBe('onOpen');

    kit.attach.setKeyboard('up');
    expect(kit.attach.state().keyboard).toBe('up');
    kit.attach.setKeyboard('down');
    expect(kit.attach.state().keyboard).toBe('down');
  });

  describe('the open settling it', () => {
    it('takes what the first feed says while it is still on the open', async () => {
      const kit = attachOn();
      await connected(kit);

      kit.attach.settleOpen('up');
      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('does nothing after a user act, whichever way it went', async () => {
      const kit = attachOn();
      await connected(kit);
      kit.attach.setKeyboard('down');

      kit.attach.settleOpen('up');
      expect(kit.attach.state().keyboard).toBe('down');

      kit.attach.setKeyboard('up');
      kit.attach.settleOpen('down');
      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('settles once: a second answer of the feed changes nothing', async () => {
      const kit = attachOn();
      await connected(kit);

      kit.attach.settleOpen('down');
      kit.attach.settleOpen('up');
      expect(kit.attach.state().keyboard).toBe('down');
    });

    it('starts as the phone made it when the request says up', async () => {
      const kit = attachOn({ keyboard: 'up' });
      await connected(kit);
      kit.attach.settleOpen('down');
      expect(kit.attach.state().keyboard).toBe('up');
    });
  });

  describe('when a physical keyboard leaves', () => {
    it('goes up while Typing is open and the Terminal Screen is in focus', async () => {
      const kit = attachOn();
      await connected(kit);
      kit.attach.terminalFocused();

      kit.attach.physicalKeyboardLeft();

      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('stays as it was with no Terminal Screen in focus', async () => {
      const kit = attachOn();
      await connected(kit);
      kit.attach.terminalFocused()();

      kit.attach.physicalKeyboardLeft();

      expect(kit.attach.state().keyboard).toBe('onOpen');
    });

    it('stays as it was while Typing is not open', async () => {
      const kit = attachOn();
      kit.attach.terminalFocused();

      kit.attach.physicalKeyboardLeft();

      expect(kit.attach.state().keyboard).toBe('onOpen');
    });
  });

  it('says it has not arrived from a break until the Topology is read again', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    expect(kit.attach.state().arrived).toBe(true);

    kit.hosts[0].drop();
    await settle();
    expect(kit.attach.state().arrived).toBe(false);
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().arrived).toBe(true);
  });

  it('keeps the intent through a break and a reconnect', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    kit.attach.setKeyboard('up');

    kit.hosts[0].drop();
    await settle();
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().keyboard).toBe('up');
  });

  describe('after a split or a New Window', () => {
    /** Two links to one tmux 3.8 server, so the second Connection sees what the first did. */
    async function onServer() {
      const server = fakeServer();
      const sessions = fakeSessions(server.pid);
      const kit = attachOn({ hosts: [fakeHost(server, sessions), fakeHost(server, sessions)] });
      await connected(kit);
      return { kit, sessions };
    }

    it.each([
      ['a split', (attach: Attach) => attach.split('right')],
      ['a New Window', (attach: Attach) => attach.newWindow()],
    ])('comes up when %s is made', async (_what, run) => {
      const { kit } = await onServer();
      expect(kit.attach.state().keyboard).toBe('onOpen');

      await run(kit.attach);

      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('stays as it was when tmux refuses the split', async () => {
      const { kit, sessions } = await onServer();
      sessions.refuse('no space for new pane');

      await expect(kit.attach.split('down')).rejects.toThrow('no space for new pane');

      expect(kit.attach.state().keyboard).toBe('onOpen');
    });

    it('stays down for a user who dismissed it, until the next Pane is made', async () => {
      const { kit } = await onServer();
      await kit.attach.split('right');
      kit.attach.setKeyboard('down');

      kit.attach.selectPane('%0');
      expect(kit.attach.state().keyboard).toBe('down');
      await kit.attach.split('down');
      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('comes up only when the Connection learns that the verb ran, if the answer was lost', async () => {
      const { kit } = await onServer();
      kit.hosts[0].mute();
      const split = kit.attach.split('right');
      await settle();
      kit.hosts[0].drop();
      await split;
      expect(kit.attach.state().keyboard).toBe('onOpen');

      kit.hosts[1].accept();
      await settle();

      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('stays down when the Session ended during the break and the verb was dropped', async () => {
      const { kit, sessions } = await onServer();
      kit.hosts[0].hold('if-shell');
      const split = kit.attach.split('right');
      await settle();
      kit.hosts[0].drop();
      await split;
      sessions.end('work');

      kit.hosts[1].accept();
      await settle();

      expect(kit.attach.state().keyboard).toBe('onOpen');
    });
  });

  describe('while a Pane is being made', () => {
    /** One tmux 3.8 server that two links reach, with %0 the only Pane the Topology lists. */
    async function making() {
      const server = fakeServer();
      const sessions = fakeSessions(server.pid);
      const kit = attachOn({ hosts: [fakeHost(server, sessions), fakeHost(server, sessions)] });
      await connected(kit);
      kit.attach.surfaceForPane('%0', fakeSurface(), GRID);
      await settle();
      return { kit, server, sessions };
    }

    it('types keys that were typed meanwhile into the new Pane, and none into the old one', async () => {
      const { kit, server } = await making();
      kit.hosts[0].hold('if-shell');

      const split = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'ab');
      kit.attach.view('%0').press('Enter');
      await settle();
      expect(server.typed('%0')).toBe('');

      kit.hosts[0].release();
      await split;
      await settle();

      expect(server.typed('%2')).toBe('ab<Enter>');
      expect(server.typed('%0')).toBe('');
      expect(kit.attach.state().keyboard).toBe('up');
    });

    it('stays on the old Pane that the user went back to, and gives each Pane the keys typed on it', async () => {
      const { kit, server } = await making();
      const [host] = kit.hosts;
      host.hold('if-shell');
      const fates: unknown[][] = [];
      const split = kit.attach.split('right', (...fate) => fates.push(fate));
      await settle();
      expect(kit.attach.state()).toMatchObject({ frontMake: 1, makeAhead: false });
      type(kit, '%0', 'new');
      expect(kit.attach.swipeMake('back')).toBe(true);
      expect(kit.attach.state()).toMatchObject({ frontMake: null, makeAhead: true, staysOnPane: true });
      type(kit, '%0', 'old');
      await settle();

      host.answering('list-panes', (command) => command.includes("'-s'") ? ['%0', '%2'] : [
        `0\t%0\tzsh\t${wentBack ? 1 : 0}\t/home/user\tb25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]`,
        `1\t%2\tzsh\t${wentBack ? 0 : 1}\t/home/user\tb25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]`,
      ]);
      let wentBack = false;
      host.answering('select-pane', () => { wentBack = true; return []; });
      const actives: (string | undefined)[] = [];
      kit.attach.subscribe(({ topology }) => actives.push(topology.activePane?.id));
      host.release();
      await split;
      await settle();
      type(kit, '%0', '!');
      await settle();

      expect(host.commands).toContain("'select-pane' '-Z' '-t' '%0'");
      expect(kit.attach.state().topology.panes.map((pane) => pane.id)).toEqual(['%0', '%2']);
      expect(new Set(actives)).toEqual(new Set(['%0']));
      expect([server.typed('%0'), server.typed('%2')]).toEqual(['old!', 'new']);
      expect(kit.attach.state()).toMatchObject({ frontMake: null, makeAhead: false, staysOnPane: false, keyboard: 'onOpen' });
      expect(fates).toEqual([[{ kind: 'made', paneId: '%2' }, true]]);
    });

    /** Each Host lists the Panes that the splits made, and its active Pane follows the splits and `select-pane`. */
    function listsSplits({ kit, sessions }: Awaited<ReturnType<typeof making>>): void {
      let seen = 0;
      let active = '%0';
      const ids = () => {
        if (sessions.ran.length > seen) active = `%${sessions.ran.length + 1}`;
        seen = sessions.ran.length;
        return ['%0', ...sessions.ran.map((_, index) => `%${index + 2}`)];
      };
      const rows = () => {
        const panes = ids();
        const height = Math.floor(41 / panes.length) - 1;
        const cells = panes.map((id, index) => `49x${height},0,${index * (height + 1)},${id.slice(1)}`).join(',');
        const layout = panes.length === 1 ? 'b25d,49x41,0,0,0' : `b25d,49x41,0,0[${cells}]`;
        return panes.map((id, index) => `${index}\t${id}\tzsh\t${id === active ? 1 : 0}\t/home/user\t${layout}`);
      };
      for (const host of kit.hosts) {
        host.answering('list-panes', (command) => command.includes("'-s'") ? ids() : rows());
        host.answering('select-pane', (command) => {
          ids();
          active = /'(%\d+)'$/.exec(command)?.[1] ?? active;
          return [];
        });
      }
    }

    it('stays on the old Pane across a break, when tmux made the new one and its answer was lost', async () => {
      const made = await making();
      const { kit, server, sessions } = made;
      listsSplits(made);
      kit.hosts[0].mute();
      const split = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'new');
      expect(kit.attach.swipeMake('back')).toBe(true);
      const actives = new Set<string | undefined>();
      kit.attach.subscribe(({ topology }) => actives.add(topology.activePane?.id));
      kit.hosts[0].drop();
      await split;

      kit.hosts[1].accept();
      await settle();
      type(kit, '%0', 'old');
      await settle();

      expect(sessions.ran).toHaveLength(1);
      expect(kit.attach.state().topology.panes.map((pane) => pane.id)).toEqual(['%0', '%2']);
      expect([...actives]).toEqual(['%0']);
      expect(kit.hosts[1].commands).toContain("'select-pane' '-Z' '-t' '%0'");
      expect([server.typed('%0'), server.typed('%2')]).toEqual(['old', 'new']);
    });

    it('splits the Pane in front at a second tap after going back, and gives each new Pane its own keys', async () => {
      const made = await making();
      const { kit, server, sessions } = made;
      listsSplits(made);
      kit.hosts[0].hold('if-shell');
      const first = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'one');
      kit.attach.swipeMake('back');
      const second = kit.attach.split('down');
      await settle();
      type(kit, '%0', 'two');
      kit.hosts[0].release();
      await Promise.all([first, second]);
      await settle();

      expect(sessions.ran).toEqual(['split-window -h -Z -t %0', 'split-window -v -Z -t %0']);
      expect([server.typed('%0'), server.typed('%2'), server.typed('%3')]).toEqual(['', 'one', 'two']);
      expect(kit.attach.state().topology.activePane?.id).toBe('%3');
    });

    it('shows the typed keys for the new Pane while tmux has not answered, and tells the verb how it ended once', async () => {
      const { kit } = await making();
      kit.hosts[0].hold('if-shell');
      const fates: unknown[] = [];
      const split = kit.attach.split('right', (fate) => fates.push(fate));
      await settle();
      type(kit, '%0', 'ls');
      kit.attach.view('%0').press('Enter');
      await settle();
      expect(kit.attach.state().typedForNew).toEqual(['ls⏎']);
      expect(fates).toEqual([]);

      kit.hosts[0].release();
      await split;
      await settle();
      expect(kit.attach.state().typedForNew).toEqual([]);
      expect(fates).toEqual([{ kind: 'made', paneId: '%2' }]);
    });

    it('tells a refused split to its watcher', async () => {
      const { kit, sessions } = await making();
      sessions.refuse('no space for new pane');
      const fates: unknown[] = [];
      await expect(kit.attach.split('down', (fate) => fates.push(fate))).rejects.toThrow('no space for new pane');
      expect(fates).toEqual([{ kind: 'refused', error: 'no space for new pane' }]);
    });

    it('keeps typing into the new Pane until the Topology says which Pane is active', async () => {
      const { kit, server } = await making();
      kit.hosts[0].hold('if-shell');
      const split = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'a');

      // tmux made the Pane, and the Topology is not read yet.
      kit.hosts[0].hold('list-windows');
      kit.hosts[0].release('if-shell');
      await settle();
      type(kit, '%0', 'b');

      kit.hosts[0].release();
      await split;
      await settle();
      expect(server.typed('%2')).toBe('ab');
      expect(server.typed('%0')).toBe('');
      type(kit, '%0', 'c');
      await settle();

      // The Topology is read: it says %0 is active, so this is the rule of the active Pane again.
      expect(server.typed('%0')).toBe('c');
      expect(server.typed('%2')).toBe('ab');
    });

    it('drops them when tmux refuses the split, and the keyboard stays down', async () => {
      const { kit, server, sessions } = await making();
      sessions.refuse('no space for new pane');
      kit.hosts[0].hold('if-shell');
      const split = kit.attach.split('down');
      await settle();
      type(kit, '%0', 'ls');

      kit.hosts[0].release();
      await expect(split).rejects.toThrow('no space for new pane');
      await settle();

      expect(server.typed('%0')).toBe('');
      expect(kit.attach.state().keyboard).toBe('onOpen');
      expect(kit.attach.state().input).toEqual([
        expect.objectContaining({ kind: 'lost', paneId: '%0', count: 2 }),
      ]);

      expect(kit.attach.heldInput('%0', 'send')).toBe(false);
      await settle();
      expect(server.typed('%0')).toBe('');
    });

    it('drops them when the verb is dropped across a break', async () => {
      const { kit, server, sessions } = await making();
      kit.hosts[0].hold('if-shell');
      const split = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'ls');
      kit.hosts[0].drop();
      await split;
      sessions.end('work');

      kit.hosts[1].accept();
      await settle();

      expect(server.typed('%0')).toBe('');
      expect(kit.attach.state().input).toEqual([
        expect.objectContaining({ kind: 'lost', paneId: '%0', count: 2 }),
      ]);
    });

    it('types them into the Pane that the break hid, once the next Connection learns that tmux made it', async () => {
      const { kit, server } = await making();
      kit.hosts[0].mute();
      const split = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'ls');
      kit.hosts[0].drop();
      await split;
      expect(server.typed('%2')).toBe('');

      kit.hosts[1].accept();
      await settle();

      expect(server.typed('%2')).toBe('ls');
      expect(server.typed('%0')).toBe('');
    });

    it('gives each of two quick taps the keys that came after it', async () => {
      const { kit, server } = await making();
      kit.hosts[0].hold('if-shell');
      const first = kit.attach.split('right');
      await settle();
      type(kit, '%0', 'one');
      const second = kit.attach.split('down');
      await settle();
      type(kit, '%0', 'two');

      kit.hosts[0].release();
      await Promise.all([first, second]);
      await settle();

      expect(server.typed('%2')).toBe('one');
      expect(server.typed('%3')).toBe('two');
      expect(server.typed('%0')).toBe('');
    });

    it('takes the clear and the paste of the active Pane into the new Pane as well', async () => {
      const { kit, server } = await making();
      kit.hosts[0].hold('if-shell');
      const split = kit.attach.split('right');
      await settle();
      kit.attach.clearPane();
      await kit.attach.paste({ kind: 'text', text: 'pasted' }, async () => true);

      kit.hosts[0].release();
      await split;
      await settle();

      expect(server.typed('%2')).toBe('<C-l><clear-history>pasted');
      expect(server.typed('%0')).toBe('');
    });
  });

  it('types a key of a Surface that is not the active Pane into the active Pane', async () => {
    const { kit, server } = await split();

    type(kit, '%2', 'abc');
    await settle();

    expect(server.typed('%0')).toBe('abc');
    expect(server.typed('%2')).toBe('');
  });

  it('follows the active Pane when the user picks another one', async () => {
    const { kit, server } = await split();

    kit.attach.selectPane('%2');
    type(kit, '%0', 'abc');
    await settle();

    expect(server.typed('%0')).toBe('');
    expect(server.typed('%2')).toBe('abc');
  });
});

describe('the cursor and the Panes it has painted', () => {
  it('shows the cursor on the active Pane once it is painted and keys reach it', async () => {
    const kit = attachOn();
    await connected(kit);

    const surface = await painted(kit);

    expect(lastCursor(surface.written)).toBe('shown');
    expect([...kit.attach.state().painted]).toEqual(['%0']);
    expect(kit.attach.state().paintedOnce).toBe(true);
  });

  it('shows no cursor on a Surface that arrives before the Connection is up', async () => {
    const kit = attachOn();
    const surface = await painted(kit);
    expect(lastCursor(surface.written)).toBe('hidden');
    expect(kit.attach.state().painted.size).toBe(0);
  });

  it('hides the cursor when the link drops, keeps the content painted, and shows it after the next paint', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    const surface = await painted(kit);

    kit.hosts[0].drop();
    await settle();
    expect(lastCursor(surface.written)).toBe('hidden');
    expect([...kit.attach.state().painted]).toEqual(['%0']);

    await connected(kit, 1);
    await settle();
    expect(lastCursor(surface.written)).toBe('shown');
  });

  it('hides the cursor during a Session switch', async () => {
    const kit = attachOn();
    await connected(kit);
    const surface = await painted(kit);
    kit.hosts[0].hold('switch-client');

    const switching = kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();
    expect(lastCursor(surface.written)).toBe('hidden');

    kit.hosts[0].release();
    await switching;
    await settle();
    expect(lastCursor(surface.written)).toBe('shown');
  });

  it('forgets a Pane as painted when its Surface goes or is replaced by a blank one', async () => {
    const kit = attachOn();
    await connected(kit);
    await painted(kit);

    kit.attach.surfaceForPane('%0', fakeSurface());
    expect(kit.attach.state().painted.size).toBe(0);

    await painted(kit);
    kit.attach.surfaceForPane('%0', null);
    expect(kit.attach.state().painted.size).toBe(0);
    expect(kit.attach.state().paintedOnce).toBe(true);
  });
});

describe('the order an Attach happens in', () => {
  it('connects, checks the key, opens, sizes, zooms, reads', async () => {
    const kit = attachOn();
    kit.attach.windowGridReported({ cols: 32, rows: 11 }, PHONE);
    kit.clock.advance(6);
    kit.attach.windowGridReported(GRID, PHONE);
    kit.clock.advance(GRID_SETTLE_MS * 2);
    await settle();

    expect(kit.hosts[0].attachCommand).toContain('-C');
    expect(kit.wrote).toContain('fingerprint host-1 SHA256:abcdef');

    kit.hosts[0].accept();
    await settle();

    // Size first, so the capture that follows is of a Pane the size of the
    // Surface; then Zoom, then the Topology, then the Session list.
    expect(kit.hosts[0].verbs()).toEqual([
      // Size first, then the Zoom preference — read, then applied because this
      // Window was not zoomed — then the Topology, then the Session list. The
      // size goes with a claim on the Window, so a laptop that typed last does
      // not keep it.
      'select-window',
      'refresh-client',
      // What this tmux can do with typed keys, read before the first key needs it.
      'display-message',
      'list-windows',
      'resize-pane',
      'list-windows',
      'list-panes',
      'list-sessions',
      // The phone's own Client name and the other Clients, so a screen's
      // detach is known for one.
      'display-message',
      'list-clients',
    ]);
    // The pre-layout grid never reached tmux.
    expect(kit.hosts[0].commands[1]).toContain("'-C' '49x41'");
  });

  it('waits for no Surface, and says its size only once a Surface reports a grid that has stopped moving', async () => {
    const kit = attachOn();
    await settle();
    expect(kit.hosts[0].attachCommand).toContain('-C');

    kit.hosts[0].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.hosts[0].verbs()).toContain('list-panes');
    // No size said: tmux leaves the Window at the size it has.
    expect(kit.hosts[0].verbs()).not.toContain('refresh-client');

    kit.attach.windowGridReported({ cols: 32, rows: 11 }, PHONE);
    kit.clock.advance(6);
    kit.attach.windowGridReported(GRID, PHONE);
    kit.clock.advance(GRID_SETTLE_MS * 2);
    await settle();

    const resizes = kit.hosts[0].commands.filter((command) => command.startsWith("'refresh-client'"));
    expect(resizes).toEqual([expect.stringContaining("'-C' '49x41'")]);
  });

  it('publishes connecting and then connected', async () => {
    const kit = attachOn();
    await connected(kit);
    expect(kit.phases()[0]).toBe('connecting');
    expect(kit.phases()[kit.phases().length - 1]).toBe('connected');
    expect(kit.attach.state().sessionName).toBe('work');
  });

  it('stamps the Session as recently opened, once it actually opened', async () => {
    const kit = attachOn();
    expect(kit.wrote).not.toContain('session host-1 work');
    await connected(kit);
    expect(kit.wrote).toContain('session host-1 work');
  });

  it('records the Last Place, with its Topic, once the Session actually opened', async () => {
    const kit = attachOn({ topicId: 'topic-7' });
    await settle();
    expect(kit.wrote.filter((line) => line.startsWith('last place'))).toEqual([]);
    await connected(kit);
    await settle();
    expect(kit.wrote).toContain('last place host-1 work topic-7');
  });

  it('ends in a disconnected phase carrying tmux’s own words for a refusal', async () => {
    const kit = attachOn();
    kit.attach.windowGridReported(GRID, PHONE);
    kit.clock.advance(GRID_SETTLE_MS * 2);
    await settle();

    kit.hosts[0].refuse("can't find session: work");
    await settle();

    const phase = kit.attach.state().phase;
    expect(phase.kind).toBe('disconnected');
    if (phase.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(phase.reason.kind).toBe('session-ended');
    expect(phase.reason.detail).toContain("can't find session");
  });

  it('says a Host it could not reach is a Host it could not reach', async () => {
    const kit = attachOn({ failLink: () => Object.assign(new Error('no route'), {}) });
    await settle();

    const phase = kit.attach.state().phase;
    if (phase.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(phase.reason.kind).toBe('host-unreachable');
  });

  it('never reaches the Host for a credential that is not there', async () => {
    const kit = attachOn({ failLink: () => new MissingCredentialError() });
    await settle();

    const phase = kit.attach.state().phase;
    if (phase.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(phase.reason.kind).toBe('authentication');
  });
});

describe('the options of the Session and its Window', () => {
  /** The tmux verbs that change an option or a hook. */
  const SETS = ['set', 'set-option', 'setw', 'set-window-option', 'set-hook'];

  /** Every command of a line, the ones that `if-shell` runs too. */
  function everyCommand(line: string): string[][] {
    return commandsOf(line).flatMap((command) => command[0] === 'if-shell'
      ? [command, ...command.slice(command.findIndex((arg) => arg.includes('#{')) + 1).flatMap(everyCommand)]
      : [command]);
  }

  it('stay as they were from the attach to the close, with no hook set', async () => {
    const server = fakeServer();
    const kit = attachOn({ hosts: [fakeHost(server)] });
    await connected(kit);
    await painted(kit);
    kit.attach.view('%0').type(new TextEncoder().encode('echo hi'));
    kit.attach.view('%0').press('Enter');
    kit.attach.view('%0').scroll(3, GRID);
    kit.attach.setZoom(false);
    await settle();
    await kit.attach.close();

    expect(server.typed()).toBe('echo hi<Enter>');
    const attachWords = kit.hosts[0].attachCommand.split(/\s+/).map((word) => word.replace(/['"]/g, ''));
    expect(attachWords.filter((word) => SETS.includes(word))).toEqual([]);
    // A Pane's own option (`-p`) is the record of its typed keys, which no other Client reads.
    const sets = kit.hosts[0].commands.flatMap(everyCommand)
      .filter(([verb, ...args]) => SETS.includes(verb) && !args.includes('-p'));
    expect(sets).toEqual([]);
  });
});

describe('a pick while the link is down', () => {
  const shell = '@0\t0\t1\t2\t0\tshell\tzsh';
  const logs = '@1\t1\t0\t1\t0\tlogs\ttail';
  const web = '@2\t2\t0\t1\t0\tweb-dev\tzsh';
  const layout = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';

  async function offline() {
    const server = fakeServer();
    const hosts = [fakeHost(server), fakeHost(server)];
    for (const host of hosts) {
      host.answering('list-windows', [shell, logs, web]);
      host.answering('list-panes', [
        `0\t%0\tzsh\t1\t/home/user\t${layout}`,
        `1\t%2\tzsh\t0\t/home/user\t${layout}`,
      ]);
    }
    const kit = attachOn({ hosts });
    await connected(kit);
    hosts[0].drop();
    await settle();
    const back = hosts[1];
    const reconnect = async () => {
      back.accept();
      await settle(); // Connect and read the Topology.
      await settle(); // Apply Zoom and read again after a Window pick.
    };
    return { ...kit, server, back, reconnect };
  }

  it('keeps the screen, replaces logs with web-dev and picks its new index once', async () => {
    const { attach, back, reconnect } = await offline();
    expect(await attach.selectWindow('@1')).toBe('waits');
    expect(attach.state().heldPick?.label).toBe('logs');
    expect(await attach.selectWindow('@2')).toBe('waits');
    expect(attach.state().heldPick?.label).toBe('web-dev');
    expect(attach.state().topology.activeWindow?.id).toBe('@0');
    back.answering('list-windows', [shell, logs, web.replace('@2\t2', '@2\t4')]);
    await reconnect();
    const selections = back.commands.filter((line) => line.startsWith("'select-window' '-t'"));
    expect(selections).toHaveLength(1);
    expect(selections[0]).toContain(':4');
    expect(attach.state().heldPick).toBeNull();
  });

  it.each(['cancel', 'leave', 'close', 'current'] as const)('forgets a pick on %s', async (how) => {
    const { attach, back, reconnect } = await offline();
    const leave = attach.terminalFocused();
    await attach.selectWindow('@1');
    if (how === 'cancel') attach.cancelPick();
    if (how === 'leave') leave();
    if (how === 'close') await attach.close();
    if (how === 'current') await attach.selectWindow('@0');
    expect(attach.state().heldPick).toBeNull();
    if (how !== 'close') await reconnect();
    expect(back.commands.join('\n')).not.toContain("'select-window' '-t'");
  });

  it('lets a newer tap win during the first read after reconnect', async () => {
    const { attach, back, reconnect } = await offline();
    await attach.selectWindow('@1');
    back.hold('list-windows');
    await reconnect();
    expect(await attach.selectWindow('@2')).toBe('waits');
    back.release();
    await settle();
    await settle();
    const selections = back.commands.filter((line) => line.startsWith("'select-window' '-t'"));
    expect(selections).toHaveLength(1);
    expect(selections[0]).toContain(':2');
  });

  it('lets Cancel win while the fresh Window list is in flight', async () => {
    const { attach, back, reconnect } = await offline();
    await attach.selectWindow('@1');
    back.hold('list-windows');
    await reconnect();
    attach.cancelPick();
    back.release();
    await settle();
    expect(back.commands.join('\n')).not.toContain("'select-window' '-t'");
  });

  it.each(['renumbered', 'restarted'] as const)('never follows a reused index or id when tmux %s', async (how) => {
    const { attach, back, server, reconnect } = await offline();
    await attach.selectWindow('@1');
    if (how === 'restarted') server.restart();
    else back.answering('list-windows', [shell, logs.replace('@1', '@7')]);
    await reconnect();
    expect(attach.state().heldPick).toBeNull();
    expect(attach.state().pickFailure?.text).toBe('logs is closed');
    expect(back.commands.join('\n')).not.toContain("'select-window' '-t'");
  });

  it('drops the old Tab and opens the new one only when the latest pick runs', async () => {
    const { attach, reconnect } = await offline();
    const first = jest.fn(), newest = jest.fn();
    await attach.selectWindow('@1', first);
    await attach.selectWindow('@2', newest);
    expect(newest).not.toHaveBeenCalled();
    await reconnect();
    expect(first).not.toHaveBeenCalled();
    expect(newest).toHaveBeenCalledTimes(1);
  });

  it('keeps the existing Pane if the target is gone from the new Layout', async () => {
    const { attach, back, reconnect } = await offline();
    const moved = jest.fn();
    expect(attach.selectPane('%2', moved)).toBe('waits');
    back.answering('list-panes', ['0\t%0\tzsh\t1\t/home/user\tb25d,49x41,0,0,0']);
    await reconnect();
    expect(moved).not.toHaveBeenCalled();
    expect(attach.state().pickFailure?.text).toBe('Pane 1 is closed');
    expect(back.verbs()).not.toContain('select-pane');
  });

  it('replaces a Window with a Pane from the last Layout without a speculative move', async () => {
    const { attach, back, reconnect } = await offline();
    await attach.selectWindow('@1');
    attach.selectPaneToward('down');
    expect(attach.state().heldPick?.target).toEqual({ kind: 'pane', id: '%2', window: '@0' });
    expect(attach.state().topology.activePane?.id).toBe('%0');
    let picked = false;
    back.answering('select-pane', () => { picked = true; return []; });
    back.answering('list-panes', () => [
      `0\t%0\tzsh\t${picked ? 0 : 1}\t/home/user\t${layout}`,
      `1\t%2\tzsh\t${picked ? 1 : 0}\t/home/user\t${layout}`,
    ]);
    await reconnect();
    expect(attach.state().topology.activePane?.id).toBe('%2');
    expect(back.verbs().filter((verb) => verb === 'select-pane')).toHaveLength(1);
    expect(back.commands.join('\n')).not.toContain("'select-window' '-t'");
  });
});

function listOtherWindow(host: ReturnType<typeof fakeHost>, index: number) {
  host.answering('list-windows', ['@0\t0\t1\t2\t0\tshell\tzsh', `@${index}\t${index}\t0\t1\t0\tlogs\tzsh`]);
}

describe('the verbs', () => {
  it.each([
    ['selecting a Pane in another Window', (attach: Attach) => attach.selectWindow('@3')],
    ['splitting', (attach: Attach) => attach.split('right')],
    ['adding a Window', (attach: Attach) => attach.newWindow()],
  ])('re-applies Zoom and reads the Topology after %s', async (_what, run) => {
    const kit = attachOn();
    listOtherWindow(kit.hosts[0], 3);
    await connected(kit);
    kit.hosts[0].commands.length = 0;

    await run(kit.attach);
    await settle();

    // The Zoom preference is read and re-applied, then the Topology is read
    // again: selecting a Pane drops tmux out of zoom, and moving to another
    // Window lands on one nobody has zoomed. The marker that ends a verb's line is left out.
    expect(kit.hosts[0].verbs().filter((verb) => verb !== 'display-message').slice(1)).toEqual([
      'list-windows',
      'resize-pane',
      'list-windows',
      'list-panes',
    ]);
  });

  it('re-sizes and stamps the Recent Session when the Session is switched', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].commands.length = 0;
    kit.wrote.length = 0;

    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();

    expect(kit.attach.state().sessionName).toBe('play');
    expect(kit.wrote).toContain('session host-1 play');
    expect(kit.wrote).toContain('last place host-1 play no Topic');
    // The Session switched into has its own Window, laid out for whoever
    // attached to it last — so the size goes out again though it has not
    // changed.
    expect(kit.hosts[0].verbs()).toContain('refresh-client');
  });

  it('moves a tapped Pane before the Host is asked, and puts it back if refused', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    expect(kit.attach.state().topology.activePane?.id).toBe('%0');

    split.refuseCommand('select-pane');
    expect(kit.attach.selectPane('%2')).toBe('now');
    expect(kit.attach.selectPane('%2')).toBe('nothing');

    // Moved here first, before the Host has answered: the cursor, the keyboard
    // and the Panes sheet all follow the Topology.
    expect(kit.attach.state().topology.activePane?.id).toBe('%2');

    await settle();

    // Then refused, which is a quiet line and a Topology read that undoes the
    // guess rather than a Pane left highlighted that the Host denied.
    expect(kit.attach.state().trouble?.text).toContain('select Pane');
    expect(kit.attach.state().topology.activePane?.id).toBe('%0');
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('lets the Connection go quietly when it ends while a refused Pane pick reads the Topology again', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split, fakeHost()] });
    await connected(kit);

    split.refuseCommand('select-pane');
    split.hold('list-windows');
    expect(kit.attach.selectPane('%2')).toBe('now');
    await settle();
    split.drop();
    await settle();
    // An unhandled rejection is reported after the microtasks run out.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(kit.attach.state().phase.kind).toBe('reconnecting');
  });

  it('picks a Pane in one command, and asks tmux to carry the Zoom across', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    // Zoomed, as tmux has the Window once the Attach has applied the preference.
    split.answering('list-windows', ['@0\t0\t1\t2\t1\tshell\tzsh']);
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    split.commands.length = 0;

    kit.attach.selectPane('%2');
    await settle();

    // One command, and nothing after it. A plain `select-pane` unzooms a
    // zoomed Window, and putting the zoom back is a `list-windows`, a
    // `resize-pane` and a re-read — three round trips through which the phone
    // draws the split it is about to throw away, which reads as a flick from
    // one layout to the other on every tap. `-Z` has tmux keep the zoom
    // instead, and the Topology arrives in the notifications tmux sends of its
    // own accord.
    expect(split.verbs()).toEqual(['select-pane']);
    expect(split.commands[0]).toContain("'-Z'");
    expect(kit.attach.state().zoomed).toBe(true);
  });

  it('reads the mouse and alternate screen for the active Pane', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tclaude\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    // The program in %0 listens for the mouse, and the one in %2 does not.
    split.answering('display-message', ['0\t0\t1\t0\t49\t20\t1\t1\t1']);
    kit.attach.surfaceForPane('%0', fakeSurface(), { cols: 49, rows: 20 });
    await settle();
    split.answering('display-message', ['0\t0\t0\t100\t49\t20\t0\t1\t1']);
    kit.attach.surfaceForPane('%2', fakeSurface(), { cols: 49, rows: 20 });
    await settle();
    expect(kit.attach.state().mouseTracking).toBe(true);
    expect(kit.attach.state().alternate).toBe(true);

    kit.attach.selectPane('%2');
    expect(kit.attach.state().mouseTracking).toBe(false);
    expect(kit.attach.state().alternate).toBe(false);

    kit.attach.selectPane('%0');
    expect(kit.attach.state().mouseTracking).toBe(true);
    expect(kit.attach.state().alternate).toBe(true);
  });

  it('turns a command nobody waited on into a quiet line, not a dead screen', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].refuseCommand('list-windows');

    kit.attach.setZoom(false);
    await settle();

    expect(kit.attach.state().zoomed).toBe(false);
    expect(kit.attach.state().trouble).not.toBeNull();
    expect(kit.attach.state().phase.kind).toBe('connected');
  });
});

describe('a Window changed on the tmux side', () => {
  const TWO = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
  const THREE = 'b25d,49x41,0,0[49x13,0,0,0,49x13,0,14,2,49x13,0,28,3]';

  /** A zoomed Window of two Panes, as the Attach leaves it. */
  async function zoomedSplit() {
    const split = fakeHost();
    split.answering('list-windows', ['@0\t0\t1\t2\t1\tshell\tzsh']);
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${TWO}`,
      `1\t%2\tzsh\t0\t/home/user\t${TWO}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    expect(kit.attach.state().topology.activeWindow?.zoomed).toBe(true);
    split.commands.length = 0;
    return { kit, split };
  }

  it('zooms again when a split made there dropped the zoom', async () => {
    const { split } = await zoomedSplit();
    split.answering('list-windows', ['@0\t0\t1\t3\t0\tshell\tzsh']);
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${THREE}`,
      `1\t%2\tzsh\t0\t/home/user\t${THREE}`,
      `2\t%3\tzsh\t0\t/home/user\t${THREE}`,
    ]);

    split.notify(`%layout-change @0 ${THREE} ${THREE} *`);
    await settle();

    expect(split.verbs()).toContain('resize-pane');
  });

  it('leaves alone a Window that was only unzoomed, as somebody at the laptop meant', async () => {
    const { split } = await zoomedSplit();
    split.answering('list-windows', ['@0\t0\t1\t2\t0\tshell\tzsh']);

    split.notify(`%layout-change @0 ${TWO} ${TWO} *`);
    await settle();

    expect(split.verbs()).not.toContain('resize-pane');
  });
});

describe('the Theme’s colours', () => {
  const SOLARIZED: PaneColours = { foreground: '#657b83', background: '#fdf6e3' };
  const GRUVBOX: PaneColours = { foreground: '#ebdbb2', background: '#1d2021' };

  /** The colour reports sent, as `<pane> <OSC>` for each. */
  function reports(host: ReturnType<typeof fakeHost>): string[] {
    return host.commands
      .filter((line) => line.startsWith("'refresh-client' '-r' "))
      .map((line) => {
        const [, pane, osc] = /^'refresh-client' '-r' "(%\d+):\\033\](1[01]);/.exec(line) ?? [];
        return `${pane} ${osc}`;
      });
  }

  it('waits for Host key acceptance before it writes colours to a Pane', async () => {
    const kit = attachOn({ colours: SOLARIZED, verdict: { kind: 'changed', stored: 'old' } });
    await connected(kit);
    expect(reports(kit.hosts[0])).toEqual([]);
    await kit.attach.acceptHostKey();
    await settle();
    expect(reports(kit.hosts[0]).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
  });

  it('tells tmux the colours of every Pane in the Session once attached', async () => {
    const kit = attachOn({ colours: SOLARIZED });
    await connected(kit);

    expect(kit.hosts[0].commands).toContain(
      `'refresh-client' '-r' "%0:\\033]11;rgb:fdfd/f6f6/e3e3\\033\\\\"`,
    );
    expect(kit.hosts[0].commands).toContain(
      `'refresh-client' '-r' "%5:\\033]10;rgb:6565/7b7b/8383\\033\\\\"`,
    );
    expect(reports(kit.hosts[0]).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
  });

  it('tells only a Pane that appears later, such as a split', async () => {
    const kit = attachOn({ colours: SOLARIZED });
    await connected(kit);
    const host = kit.hosts[0];
    host.commands.length = 0;
    const TWO = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,7]';
    host.answering('list-panes', (command) => command.includes("'-s'")
      ? ['%0', '%5', '%7']
      : [`0\t%0\tzsh\t1\t/home/user\t${TWO}`, `1\t%7\tzsh\t0\t/home/user\t${TWO}`]);
    host.answering('list-windows', ['@0\t0\t1\t2\t0\tshell\tzsh']);

    host.notify(`%layout-change @0 ${TWO} ${TWO} *`);
    await settle();

    expect(reports(host)).toEqual(['%7 10', '%7 11']);
  });

  it('tells every Pane again when the Theme changes, and nothing when it does not', async () => {
    const kit = attachOn({ colours: SOLARIZED });
    await connected(kit);
    const host = kit.hosts[0];
    host.commands.length = 0;

    kit.attach.coloursChanged({ ...SOLARIZED });
    await settle();
    expect(reports(host)).toEqual([]);

    kit.attach.coloursChanged(GRUVBOX);
    await settle();
    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
    expect(host.commands).toContain(`'refresh-client' '-r' "%5:\\033]11;rgb:1d1d/2020/2121\\033\\\\"`);
  });

  it('waits for the app to come back before it tells tmux of a change made in the background', async () => {
    const kit = attachOn({ colours: SOLARIZED });
    await connected(kit);
    const host = kit.hosts[0];
    host.commands.length = 0;

    kit.attach.lifecycleChanged('background');
    kit.attach.coloursChanged(GRUVBOX);
    await settle();
    expect(host.commands).toEqual([]);

    kit.attach.lifecycleChanged('active');
    await settle();
    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
  });

  /** An Attach shown a Window of two Panes, %0 and %7, in a Session with %5 elsewhere, told once. */
  async function twoPanes() {
    const host = fakeHost();
    listOtherWindow(host, 3);
    const TWO = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,7]';
    host.answering('list-panes', (command) => command.includes("'-s'")
      ? ['%0', '%5', '%7']
      : [`0\t%0\tzsh\t1\t/home/user\t${TWO}`, `1\t%7\tzsh\t0\t/home/user\t${TWO}`]);
    const kit = attachOn({ hosts: [host], colours: SOLARIZED });
    await connected(kit);
    await settle();
    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11', '%7 10', '%7 11']);
    host.commands.length = 0;
    return { kit, host };
  }

  it('writes every Pane of the Window again when the phone picks a Pane', async () => {
    const { kit, host } = await twoPanes();

    expect(kit.attach.selectPane('%7')).toBe('now');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);
  });

  it('writes every Pane of the Window again when the phone picks a Pane toward a direction', async () => {
    const { kit, host } = await twoPanes();

    kit.attach.selectPaneToward('down');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);
  });

  it('writes every Pane of the Window now shown when the phone picks a Window', async () => {
    const { kit, host } = await twoPanes();
    host.answering('list-windows', ['@0\t0\t0\t2\t0\tshell\tzsh', '@3\t3\t1\t1\t0\tlogs\tzsh']);
    host.answering('list-panes', (command) => command.includes("'-s'")
      ? ['%0', '%5', '%7', '%9']
      : ['0\t%9\tzsh\t1\t/home/user\tb25d,49x41,0,0,9']);

    await kit.attach.selectWindow('@3');
    await settle();

    // Only the Window now shown: %0 and %7 stay as they were.
    expect([...new Set(reports(host))].sort()).toEqual(['%9 10', '%9 11']);
  });

  it('writes a Window the phone told before when the phone picks it', async () => {
    const { kit, host } = await twoPanes();

    await kit.attach.selectWindow('@0');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);
  });

  it('writes every Pane of the Session switched to, even one told before', async () => {
    const { kit, host } = await twoPanes();

    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();

    expect(host.commands).toContain(`'list-panes' '-s' '-t' 'play:' '-F' '<session-panes>#{pane_id}'`);
    expect([...new Set(reports(host))].sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11', '%7 10', '%7 11']);
  });

  it('writes every Pane of the Session again when the app comes back with the link alive', async () => {
    const { kit, host } = await twoPanes();

    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11', '%7 10', '%7 11']);
  });

  it('writes nothing for a pick while the app is in the background', async () => {
    const { kit, host } = await twoPanes();

    kit.attach.lifecycleChanged('background');
    kit.attach.selectPaneToward('down');
    await settle();

    expect(reports(host)).toEqual([]);
  });

  /** A key typed on the phone, into the Pane shown. */
  const key = (kit: ReturnType<typeof attachOn>) => kit.attach.view('%0').type(new TextEncoder().encode('a'));

  it('writes the Window again on the first key after another screen moves its focus, and only then', async () => {
    const { kit, host } = await twoPanes();
    host.notify('%window-pane-changed @0 %7');
    await settle();
    expect(reports(host)).toEqual([]);

    key(kit);
    await settle();
    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);

    host.commands.length = 0;
    key(kit);
    kit.attach.view('%0').press('Enter');
    await settle();
    expect(reports(host)).toEqual([]);
  });

  it('writes the Window again on the first key after another screen switches the Session’s Window', async () => {
    const { kit, host } = await twoPanes();
    host.notify('%session-changed $1 work');
    host.notify('%session-window-changed $1 @0');
    await settle();

    kit.attach.view('%0').press('Enter');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);
  });

  it('writes the Window again on the first key after another Client comes into the Session', async () => {
    const { kit, host } = await twoPanes();
    host.notify('%session-changed $1 work');
    host.notify('%client-session-changed /dev/ttys004 $1 work');
    await settle();

    key(kit);
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%7 10', '%7 11']);
  });

  it('leaves alone a focus change on another Session or another Window', async () => {
    const { kit, host } = await twoPanes();
    host.notify('%session-changed $1 work');
    host.notify('%window-pane-changed @4 %9');
    host.notify('%session-window-changed $2 @4');
    await settle();

    key(kit);
    await settle();

    expect(reports(host)).toEqual([]);
  });

  it('does not count the phone’s own pick as another screen’s', async () => {
    const { kit, host } = await twoPanes();
    host.notify('%session-changed $1 work');
    expect(kit.attach.selectPane('%7')).toBe('now');
    await settle();
    host.notify('%window-pane-changed @0 %7');
    kit.attach.selectPaneToward('up');
    await settle();
    host.notify('%window-pane-changed @0 %0');
    await settle();
    host.commands.length = 0;

    key(kit);
    await settle();

    expect(reports(host)).toEqual([]);
  });

  it('writes the Window again on the first key after another Client resized it', async () => {
    const kit = attachOn({ colours: SOLARIZED });
    await connected(kit);
    const host = kit.hosts[0];
    host.notify('%layout-change @0 b25d,115x72,0,0,0 b25d,115x72,0,0,0 *');
    await settle();
    host.commands.length = 0;

    key(kit);
    await settle();
    expect(reports(host).sort()).toEqual(['%0 10', '%0 11']);
    expect(host.commands).toContain("'refresh-client' '-C' '49x41'");

    host.commands.length = 0;
    key(kit);
    await settle();
    expect(reports(host)).toEqual([]);
  });

  it('sends nothing for colours on a key when no other screen acted', async () => {
    const { kit, host } = await twoPanes();

    key(kit);
    kit.attach.view('%0').press('Enter');
    await settle();

    expect(host.commands.filter((line) => line.startsWith("'refresh-client' '-r'") ||
      line.startsWith("'list-panes' '-s'"))).toEqual([]);
  });

  /** A Host with the phone's own control Client, a screen's and a Listener's. */
  function withClients(host: ReturnType<typeof fakeHost>, clients: string[]) {
    host.answering('display-message', (command) => command.includes('#{client_name}')
      ? ['client-1']
      : ['0\t0\t0\t100\t49\t41\t0\t1\t1']);
    host.answering('list-clients', clients);
  }

  const CLIENTS = [
    'client-1\t1\tattached,focused,control-mode,UTF-8',
    'client-2\t1\tattached,focused,control-mode,UTF-8',
    'client-3\t1\tattached,focused,control-mode,ignore-size,UTF-8',
  ];

  it('writes every Pane of the Session again when a screen’s control Client detaches', async () => {
    const host = fakeHost();
    withClients(host, CLIENTS);
    const kit = attachOn({ hosts: [host], colours: SOLARIZED });
    await connected(kit);
    await settle();
    host.commands.length = 0;

    host.notify('%client-detached client-2');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
  });

  it('writes nothing when a Listener, a control Client with ignore-size, detaches', async () => {
    const host = fakeHost();
    withClients(host, CLIENTS);
    const kit = attachOn({ hosts: [host], colours: SOLARIZED });
    await connected(kit);
    await settle();
    host.commands.length = 0;

    host.notify('%client-detached client-3');
    host.notify('%client-detached /dev/ttys004');
    await settle();

    expect(reports(host)).toEqual([]);
  });

  it('knows a screen that came into a Session after the Attach when it detaches', async () => {
    const host = fakeHost();
    withClients(host, CLIENTS.slice(0, 1));
    const kit = attachOn({ hosts: [host], colours: SOLARIZED });
    await connected(kit);
    await settle();
    host.answering('list-clients', CLIENTS);
    host.notify('%client-session-changed client-2 $1 other');
    await settle();
    host.commands.length = 0;

    host.notify('%client-detached client-2');
    await settle();

    expect(reports(host).sort()).toEqual(['%0 10', '%0 11', '%5 10', '%5 11']);
  });

  it('carries on attached when tmux is too old to take a report', async () => {
    const host = fakeHost();
    host.refuseCommand('refresh-client');
    const kit = attachOn({ hosts: [host], colours: SOLARIZED });
    await connected(kit);

    expect(reports(host)).toHaveLength(4);
    expect(kit.attach.state()).toMatchObject({ phase: { kind: 'connected' }, trouble: null });
  });
});

describe('the Key Row’s Shortcuts', () => {
  /** The answer to a question that a paste of one line never asks. */
  const never = () => Promise.reject(new Error('asked to run lines'));

  const stagedImage: AttachmentFile = {
    id: 'staged-1',
    uri: 'file:///cache/composer/1/pasted-image.png',
    name: 'pasted-image.png',
    size: 3,
    image: true,
    open: () => ({ readBytes: () => new Uint8Array(), close: () => {} }),
    dispose: () => {},
  };

  /** An Attach on a server that keeps what each Pane was typed. */
  async function onServer(options: { upload?: Upload } = {}) {
    const server = fakeServer();
    const kit = attachOn({ hosts: [fakeHost(server), fakeHost(server)], ...options });
    await connected(kit);
    kit.hosts[0].commands.length = 0;
    return { kit, server };
  }

  it('pastes text into the active Pane and presses nothing after it', async () => {
    const { kit, server } = await onServer();

    await kit.attach.paste({ kind: 'text', text: 'rm -rf build' }, never);
    await settle();

    // A paste is not a send: no Enter, and no other key either.
    expect(server.typed()).toBe('rm -rf build');
    expect(server.buffers()).toEqual([]);
    expect(kit.hosts[0].commands.join('\n')).toMatch(/'paste-buffer'.*'-t' '%0'/);
  });

  it('uploads a pasted image and pastes its path, quoted for a shell', async () => {
    const uploaded: AttachmentFile[] = [];
    const { kit, server } = await onServer({
      upload: (file) => {
        uploaded.push(file);
        return Promise.resolve("/tmp/muxify/it's a shot.png");
      },
    });

    await kit.attach.paste({ kind: 'image', file: stagedImage }, never);
    await settle();

    expect(uploaded).toEqual([stagedImage]);
    // The path as the Composer writes one into a message: single-quoted, with
    // its own quote closed, escaped and reopened.
    expect(server.typed()).toBe("'/tmp/muxify/it'\\''s a shot.png'");
  });

  it('uploads a pasted image through the Host Server and pastes the path it answers', async () => {
    const host = fakeHostServer();
    host.on.upload = () => ({ path: '/tmp/muxify-paste.AbCdEfGh/pasted-image.png' });
    const { kit, server } = await onServer({ upload: attachmentUpload(() => host.server, undefined) });

    const image = { ...stagedImage, open: () => ({ readBytes: () => Uint8Array.of(1, 2, 3), close: () => {} }) };

    await kit.attach.paste({ kind: 'image', file: image }, never);
    await settle();

    expect(host.requests).toEqual([{ upload: { name: 'pasted-image.png', offset: 0, data: 'AQID', last: true } }]);
    expect(server.typed()).toBe("'/tmp/muxify-paste.AbCdEfGh/pasted-image.png'");
  });

  it('refuses an image on a Connection that cannot upload, and pastes nothing', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].commands.length = 0;

    await expect(kit.attach.paste({ kind: 'image', file: stagedImage }, never)).rejects.toThrow(
      'This Connection cannot upload attachments.',
    );
    expect(kit.hosts[0].commands).toEqual([]);
  });

  it('drops an offline paste without showing its text', async () => {
    const { kit, server } = await onServer();
    // The Pane on screen: its mark is read, so the next Connection can tell it is the same Pane.
    kit.attach.view('%0');
    await settle();
    kit.hosts[0].drop();
    await settle();

    await kit.attach.paste({ kind: 'text', text: 'late' }, never);
    expect(kit.attach.state().input).toEqual([{ kind: 'waiting', paneId: '%0' }]);
    kit.hosts[1].accept();
    await settle();

    expect(server.typed()).toBe('');
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', paste: true, count: 0 }]);
  });

  it('refuses two lines with no Connection, which cannot ask the program how it takes them', async () => {
    const { kit, server } = await onServer();
    kit.hosts[0].drop();
    await settle();

    await expect(kit.attach.paste({ kind: 'text', text: 'make\nmake install' }, never)).rejects.toThrow(
      'The Connection changed.',
    );
    expect(kit.attach.state().input).toEqual([]);
    expect(server.typed()).toBe('');
  });

  it('pastes after the keys typed before it, which wait for their turn', async () => {
    const { kit, server } = await onServer();
    kit.hosts[0].hold('if-shell');
    kit.attach.view('%0').type(new TextEncoder().encode('echo '));
    await kit.attach.paste({ kind: 'text', text: 'pasted' }, never);
    kit.attach.view('%0').type(new TextEncoder().encode('!'));
    kit.hosts[0].release();
    await settle();

    expect(server.typed()).toBe('echo pasted!');
  });

  it('pastes two lines whole into a program that asked for bracketed paste', async () => {
    const { kit, server } = await onServer();

    await kit.attach.paste({ kind: 'text', text: 'make\nmake install' }, never);
    await settle();

    expect(server.typed()).toBe('make\nmake install');
  });

  it('asks before two lines go to a program that runs each line, and pastes nothing on a no', async () => {
    const { kit, server } = await onServer();
    kit.hosts[0].answering('display-message', ['0\t0\t0\t100\t49\t41\t0\t1\t0']);

    await kit.attach.paste({ kind: 'text', text: 'make\nmake install' }, () => Promise.resolve(false));
    await settle();
    expect(server.typed()).toBe('');
    expect(kit.hosts[0].verbs()).not.toContain('set-buffer');

    await kit.attach.paste({ kind: 'text', text: 'make\nmake install' }, () => Promise.resolve(true));
    await settle();
    expect(server.typed()).toBe('make\nmake install');
  });
});

describe('a Session that is let go', () => {
  it('tells no subscriber and writes no command, however much was in flight', async () => {
    const kit = attachOn();
    await connected(kit);

    // Everything at once, and then the Attach closed under all of it.
    void kit.attach.split('down');
    kit.attach.setZoom(false);
    kit.attach.refreshSessions();
    kit.attach.refreshTopology();
    await kit.attach.close();

    const afterClose = kit.seen.length;
    const written = kit.hosts[0].commands.length;

    kit.attach.windowGridReported({ cols: 40, rows: 20 }, PHONE);
    kit.attach.sheetPresented(false);
    kit.attach.selectPane('%0');
    kit.attach.refreshSessions();
    kit.clock.advance(10_000);
    await settle();

    expect(kit.seen).toHaveLength(afterClose);
    expect(kit.hosts[0].commands).toHaveLength(written);
    expect(kit.hosts[0].channelOpen).toBe(false);
    expect(kit.attach.state().phase.kind).toBe('closed');
  });

  it('never reconnects on its own', async () => {
    const kit = attachOn();
    await connected(kit);

    await kit.attach.close();
    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.opened).toHaveLength(1);
  });
});

describe('saying why a Connection ended', () => {
  it('reads tmux letting go as the Session ending, with no reconnect', async () => {
    const kit = attachOn();
    await connected(kit);

    kit.hosts[0].exit('server exited unexpectedly');
    await settle();

    const phase = kit.attach.state().phase;
    if (phase.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(phase.reason.kind).toBe('session-ended');
    expect(kit.opened).toHaveLength(1);
  });

  it('reads the channel disappearing as the transport, and tries at once', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].drop();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('reconnecting');
    expect(kit.attach.state().link).toMatchObject({ kind: 'suspect', tries: 0 });

    await connected(kit, 1);
    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.opened).toHaveLength(2);
  });
});

describe('the Connection it shares with the screens', () => {
  it('discards a Connection it lost, so the next one is new', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].drop();
    await settle();

    // More than once is fine: the registry's release ignores a second call.
    expect(kit.letGo.length).toBeGreaterThan(0);
    expect(kit.letGo.every((how) => how === 'discard')).toBe(true);
  });

  it('gives a Connection back when it is closed on purpose', async () => {
    const kit = attachOn();
    await connected(kit);

    await kit.attach.close();

    expect(kit.letGo).toEqual(['close']);
  });

  it('carries on when a screen finds the Connection slow and tmux answers', async () => {
    const kit = attachOn();
    await connected(kit);

    kit.suspects[0]?.();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.said()).toContain('attach: a screen found the Connection slow; asking tmux');
    expect(kit.said()).toContain('attach: tmux answered in 0 ms; the link is open');
  });

  it('keeps a link that is only slow', async () => {
    const kit = attachOn();
    await connected(kit);

    kit.hosts[0].hold('display-message');
    kit.suspects[0]?.();
    kit.clock.advance(EXEC_DEADLINE_MS - 1000);
    await settle();
    kit.hosts[0].release();
    await settle();
    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.letGo).toEqual([]);
    expect(kit.said()).toContain(`attach: tmux answered in ${EXEC_DEADLINE_MS - 1000} ms; the link is open`);
  });

  it('drops a Connection whose tmux stopped answering while the library says it is open', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].mute();
    kit.suspects[0]?.();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    // The Link Watch holds it as a lost link that is tried at once, and says nothing for the Grace Time.
    expect(kit.seen.find((state) => state.link.kind === 'suspect')?.link).toMatchObject({ kind: 'suspect', tries: 0 });
    expect(kit.letGo.length).toBeGreaterThan(0);
    expect(kit.letGo.every((how) => how === 'discard')).toBe(true);
    expect(kit.said()).toContain('attach: tmux did not answer in 8 s; the link is dead');
    expect(kit.said().filter((line) => line.startsWith('attach: Connection ended:'))).toEqual([
      'attach: Connection ended: transport-lost — tmux did not answer on this Connection; it reconnects in 0 ms',
    ]);
    expect(kit.opened).toHaveLength(2);
  });

  it('asks tmux once while a probe is in flight', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].mute();
    kit.suspects[0]?.();
    kit.suspects[0]?.();
    await settle();

    expect(kit.hosts[0].commands.filter((line) => line === "'display-message' '-p' ''")).toHaveLength(1);
  });

  it('gives a busy tmux 60 seconds when SSH still answers', async () => {
    const host = fakeHost();
    host.transport.exec = jest.fn(async () => ({ stdout: '', stderr: '', exitCode: 0 }));
    const kit = attachOn({ hosts: [host, fakeHost()] });
    await connected(kit);
    host.mute();
    kit.attach.refreshSessions();
    await settle();
    kit.clock.advance(8000);
    await settle();
    kit.clock.advance(8000);
    await settle();
    expect(kit.letGo).toEqual([]);
    expect(kit.attach.state().trouble?.text).toContain('tmux');
    kit.clock.advance(43999);
    await settle();
    expect(kit.letGo).toEqual([]);
    kit.clock.advance(1);
    await settle();
    expect(kit.letGo).toEqual(['close']);
    expect(kit.opened).toHaveLength(2);
  });

  it('clears the wait when a busy tmux answers without a replacement', async () => {
    const host = fakeHost();
    host.transport.exec = async () => ({ stdout: '', stderr: '', exitCode: 0 });
    const kit = attachOn({ hosts: [host] });
    await connected(kit);
    host.hold('list-sessions');
    kit.attach.refreshSessions();
    await settle();
    kit.clock.advance(8000);
    await settle();
    kit.clock.advance(8000);
    await settle();
    expect(kit.attach.state().trouble?.text).toContain('tmux');
    host.notify('%output %0 more');
    kit.clock.advance(45_000);
    await settle();
    expect(kit.letGo).toEqual([]);
    host.release();
    await settle();
    expect(kit.attach.state().trouble).toBeNull();
    kit.clock.advance(60_000);
    await settle();
    expect(kit.letGo).toEqual([]);
  });

  it('asks again on return even if a busy tmux was already under watch', async () => {
    const host = fakeHost();
    host.transport.exec = async () => ({ stdout: '', stderr: '', exitCode: 0 });
    const kit = attachOn({ hosts: [host, fakeHost()] });
    await connected(kit);
    host.mute();
    kit.attach.refreshSessions();
    await settle();
    kit.clock.advance(8000);
    await settle();
    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();
    kit.clock.advance(7999);
    await settle();
    expect(kit.letGo).toEqual([]);
    kit.clock.advance(1);
    await settle();
    expect(kit.opened).toHaveLength(2);
  });

  it('asks tmux when a command waits past the deadline with no reply', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].mute();
    kit.attach.refreshSessions();
    await settle();
    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    expect(kit.said()).toContain('attach: a command waited 8 s with no reply; asking tmux');
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    expect(kit.seen.some((state) => state.link.kind === 'suspect')).toBe(true);
    expect(kit.letGo.every((how) => how === 'discard')).toBe(true);
  });

  it('keeps a command waiting past the deadline while Pane output keeps coming', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].hold('list-sessions');
    kit.attach.refreshSessions();
    await outputFor(kit, 2 * EXEC_DEADLINE_MS + 4000);

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.letGo).toEqual([]);
    expect(kit.said().join('\n')).not.toContain('asking tmux');
  });

  it('keeps a probe waiting past the deadline while Pane output keeps coming', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].hold('display-message');
    kit.suspects[0]?.();
    await outputFor(kit, 2 * EXEC_DEADLINE_MS + 4000);
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.hosts[0].release();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.letGo).toEqual([]);
    expect(kit.said()).toContain(`attach: tmux answered in ${2 * EXEC_DEADLINE_MS + 4000} ms; the link is open`);
  });

  it('says nothing about a dead link when the Attach is closed while it asks tmux', async () => {
    const kit = attachOn();
    await connected(kit);

    kit.hosts[0].hold('display-message');
    kit.suspects[0]?.();
    await settle();
    await kit.attach.close();
    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    expect(kit.letGo).toEqual(['close']);
    expect(kit.said().join('\n')).not.toMatch(/did not answer|closed while asking/);
  });

  it('reconnects when a screen finds the Connection slow and the link is gone', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].dieQuietly();
    kit.suspects[0]?.();
    await settle();

    expect(kit.said()).not.toContain('attach: a screen found the Connection slow; asking tmux');
    expect(kit.said()).toContain(
      'attach: Connection ended: transport-lost — The Connection to the Host was closed; it reconnects in 0 ms',
    );
    expect(kit.seen.some((state) => state.link.kind === 'suspect')).toBe(true);
    expect(kit.attach.state().phase.kind).toBe('reconnecting');
    expect(kit.letGo.every((how) => how === 'discard')).toBe(true);
  });
});

/** The real holder, holding the one Attach the kit made. */
function heldOn(options: Parameters<typeof attachOn>[0]) {
  const kit = attachOn(options);
  let opens = 0;
  const holder = createAttachHolder(() => {
    opens += 1;
    return kit.attach;
  }, { forgetLastPlace: () => Promise.resolve() });
  return { kit, holder, opens: () => opens };
}

/** What a Topic card or the Host Screen asks the holder for. */
function opening(options: { sessionName?: string; topicId?: string; restore?: Place } = {}): AttachRequest {
  return {
    host: HOST,
    destination: { sessionName: options.sessionName ?? 'work',
      topic: options.topicId ? { id: options.topicId as TopicId, seed: null } : null, restore: options.restore },
    zoomed: true,
  };
}

describe('a Draft across a switch to another Host', () => {
  const OTHER: Host = { ...HOST, id: 'host-2', displayName: 'Other' };

  /** The real holder over real Attaches, with the Composers that the app keeps. */
  function twoHosts() {
    const composers = createComposers();
    const kits: ReturnType<typeof attachOn>[] = [];
    const upload = jest.fn<ReturnType<Upload>, Parameters<Upload>>(() => new Promise(() => {}));
    const holder = createAttachHolder((request) => {
      const kit = attachOn({ host: request.host, composers, upload });
      kits.push(kit);
      return kit.attach;
    }, { forgetLastPlace: () => Promise.resolve() });
    const visit = async (host: Host) => {
      const attach = await holder.open({ ...opening(), host });
      await connected(kits.at(-1)!);
      return attach.composer;
    };
    return { holder, visit, upload };
  }

  it('is still there on the way back, and never shows on the same Pane id of the other Host', async () => {
    const { visit } = twoHosts();
    (await visit(HOST)).edit('%0', 'words on A');
    const other = await visit(OTHER);
    expect(other.draft('%0').text).toBe('');
    other.edit('%0', 'words on B');
    expect((await visit(HOST)).draft('%0').text).toBe('words on A');
    expect((await visit(OTHER)).draft('%0').text).toBe('words on B');
  });

  it('is still there after a Disconnect', async () => {
    const { holder, visit } = twoHosts();
    (await visit(HOST)).edit('%0', 'words on A');
    await holder.disconnect();
    expect((await visit(HOST)).draft('%0').text).toBe('words on A');
  });

  it('keeps its Attachments, also when their upload was cut by the switch', async () => {
    const { visit, upload } = twoHosts();
    const file = { id: 'f1', uri: 'file:///shot.png', name: 'shot.png', size: 3, image: true,
      open: () => ({ readBytes: () => new Uint8Array(), close: () => {} }), dispose: jest.fn() };
    const composer = await visit(HOST);
    composer.edit('%0', 'look');
    composer.add('%0', file.name, async () => file);
    await settle();
    void composer.send('%0');
    expect(upload).toHaveBeenCalledTimes(1);
    await visit(OTHER);
    expect((await visit(HOST)).draft('%0')).toMatchObject({
      text: 'look', attachments: [{ name: 'shot.png', phase: 'ready' }], phase: { kind: 'idle' },
      message: 'Send cancelled. Draft kept.',
    });
    expect(file.dispose).not.toHaveBeenCalled();
  });
});

describe('opening a Session again after it ended', () => {
  it('attaches again to a Session the Host made again with the same name', async () => {
    const { kit, holder, opens } = heldOn({ hosts: [fakeHost(), fakeHost()], sessionName: 'My Obsidian' });
    const first = await holder.open(opening({ sessionName: 'My Obsidian' }));
    await connected(kit);
    kit.hosts[0].exit('');
    await settle();
    const ended = kit.attach.state().phase;
    if (ended.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(ended.reason).toEqual({ kind: 'session-ended', detail: 'The Session ended' });

    const again = await holder.open(opening({ sessionName: 'My Obsidian' }));
    await settle();
    kit.hosts[1].accept();
    await settle();

    expect(again).toBe(first);
    expect(opens()).toBe(1);
    expect(kit.dialled).toHaveLength(2);
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('shows tmux’s own words when the Session is still gone', async () => {
    const { kit, holder } = heldOn({ hosts: [fakeHost(), fakeHost()], sessionName: 'My Obsidian' });
    await holder.open(opening({ sessionName: 'My Obsidian' }));
    await connected(kit);
    kit.hosts[0].exit('');
    await settle();

    await holder.open(opening({ sessionName: 'My Obsidian' }));
    await settle();
    kit.hosts[1].refuse("can't find session: My Obsidian");
    await settle();

    const phase = kit.attach.state().phase;
    if (phase.kind !== 'disconnected') throw new Error('expected disconnected');
    expect(phase.reason).toEqual({ kind: 'session-ended', detail: "can't find session: My Obsidian" });
  });
});

describe('reconnecting by hand', () => {
  it('closes everything old before opening anything new, and ends connected', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].exit('server exited unexpectedly');
    await settle();
    expect(kit.attach.state().phase.kind).toBe('disconnected');

    kit.attach.reconnect();
    await settle();
    // The first Host's channel is shut before the second is opened.
    expect(kit.hosts[0].channelOpen).toBe(false);
    expect(kit.attach.state().phase.kind).toBe('reconnecting');

    kit.hosts[1].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('reads the normal screen after reconnecting to the same Pane id', async () => {
    const before = fakeHost();
    before.answering('display-message', ['0\t0\t1\t0\t49\t41\t0\t1\t1']);
    const kit = attachOn({ hosts: [before, fakeHost()] });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface(), GRID);
    await settle();
    expect(kit.attach.state().alternate).toBe(true);

    before.drop();
    await settle();
    await connected(kit, 1);
    expect(kit.attach.state().topology.activePane?.id).toBe('%0');
    expect(kit.attach.state().alternate).toBe(false);
  });

  it('is sized from the last stable grid, with Zoom re-applied', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    // The keyboard starts to rise as the link dies: nothing settled at the
    // new shape, so the shape carried into the reconnect is the old one.
    kit.attach.windowGridReported({ cols: 49, rows: 21 }, PHONE);
    kit.clock.advance(6);
    kit.hosts[0].drop();
    await settle();
    kit.hosts[1].accept();
    await settle();

    expect(kit.hosts[1].commands[1]).toContain("'-C' '49x41'");
    expect(kit.hosts[1].verbs()).toContain('list-windows');
  });

  it('lets nothing from the Connection it replaced reach a subscriber', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].drop();
    await settle();
    const afterReplacement = kit.seen.length;

    // The dead Connection still has things to say. None of them count.
    kit.hosts[0].notify('%window-renamed @0 ghost');
    kit.hosts[0].exit('and again');
    await settle();

    expect(kit.seen).toHaveLength(afterReplacement);
  });
});

describe('the Link Watch in the Attach', () => {
  const unreachable = { code: 'TIMEOUT' };
  // The repeating wait has jitter; its middle is the wait itself.
  beforeEach(() => { jest.spyOn(Math, 'random').mockReturnValue(0.5); });
  afterEach(() => { jest.restoreAllMocks(); });
  /** An Attach whose link was up, and whose dial fails while `dial.fails` is set. */
  async function lost(failure: unknown = unreachable) {
    const dial = { fails: false };
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()], failLink: () => (dial.fails ? failure : undefined) });
    await connected(kit);
    dial.fails = true;
    kit.hosts[0].drop();
    await settle();
    return { kit, dial };
  }
  const noticeAt = (kit: ReturnType<typeof attachOn>) =>
    linkNotice(kit.attach.state().link, kit.clock.now(), false, { host: 'Dev Host', onTryNow: () => {} });
  /** Lets `ms` pass in steps of a half second, so that each try that falls due runs before the next wait is read. */
  async function pass(kit: ReturnType<typeof attachOn>, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 500) {
      kit.clock.advance(Math.min(500, left));
      await settle();
    }
  }

  it('allows 60, 120 and 240 seconds for successive silent attachments on a live SSH link', async () => {
    const hosts = Array.from({ length: 5 }, () => fakeHost());
    for (const host of hosts) host.transport.exec = async () => ({ stdout: '', stderr: '', exitCode: 0 });
    const kit = attachOn({ hosts });
    await connected(kit);
    hosts[0].drop();
    await settle();
    for (const [index, limit] of [60_000, 120_000, 240_000].entries()) {
      await pass(kit, 8000);
      kit.clock.advance(limit - 8001);
      await settle();
      expect(kit.opened).toHaveLength(index + 2);
      expect(hosts[index + 1].channelOpen).toBe(true);
      kit.clock.advance(1);
      await settle();
      expect(hosts[index + 1].channelOpen).toBe(false);
      await pass(kit, [1000, 2000, 5000][index]);
      expect(kit.opened).toHaveLength(index + 3);
    }
    hosts[4].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('tries at once, then after 1, 2 and 5 s, and shows nothing while the link is only suspect', async () => {
    const { kit } = await lost();
    expect(kit.dialled).toHaveLength(2);
    expect(kit.attach.state().phase.kind).toBe('reconnecting');
    expect(noticeAt(kit)).toBeNull();

    await pass(kit, 500);
    expect(kit.dialled).toHaveLength(2);
    await pass(kit, 500);
    expect(kit.dialled).toHaveLength(3);
    await pass(kit, 2000);
    expect(kit.dialled).toHaveLength(4);
    await pass(kit, 5000);
    expect(kit.dialled).toHaveLength(5);
    expect(kit.attach.state().link.kind).toBe('suspect');
    expect(noticeAt(kit)).toBeNull();
  });

  it('shows a Wait when the Grace Time has passed, and goes on trying', async () => {
    const { kit } = await lost();
    const published = kit.seen.length;
    await pass(kit, 1000 + 2000 + 5000);
    expect(noticeAt(kit)).toBeNull();

    await pass(kit, 2000);
    // The Attach publishes at the end of the Grace Time, so a screen draws its Wait without a try.
    expect(kit.seen.length).toBeGreaterThan(published);
    expect(noticeAt(kit)).toMatchObject({ kind: 'busy', text: 'Reconnecting' });
    expect(kit.attach.state().phase.kind).toBe('reconnecting');

    await pass(kit, 10_000);
    expect(kit.attach.state().link.kind).toBe('down');
    expect(kit.dialled).toHaveLength(6);
  });

  it('goes quiet when a try works, and is ready for the next loss', async () => {
    const { kit, dial } = await lost();
    await pass(kit, 20_000);
    expect(kit.attach.state().link.kind).toBe('down');

    dial.fails = false;
    await pass(kit, 30_000);
    await settle();
    kit.hosts[1].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.attach.state().link).toEqual({ kind: 'up' });
    expect(noticeAt(kit)).toBeNull();
  });

  it('stops at a refusal: only the user tries again, and the Cover says why', async () => {
    const { kit } = await lost({ code: 'AUTH_FAILED' });
    expect(kit.attach.state().link).toMatchObject({ kind: 'refused', reason: { kind: 'authentication' } });
    expect(kit.attach.state().phase.kind).toBe('disconnected');
    expect(noticeAt(kit)).toBeNull();
    await pass(kit, 120_000);
    expect(kit.dialled).toHaveLength(2);
  });

  it('tries at once when the app comes back, and starts the waits again', async () => {
    const { kit } = await lost();
    await pass(kit, 1000 + 2000 + 5000);
    expect(kit.dialled).toHaveLength(5);

    kit.attach.lifecycleChanged('background');
    await pass(kit, 60_000);
    expect(kit.dialled).toHaveLength(5);
    kit.attach.lifecycleChanged('active');
    await settle();
    expect(kit.dialled).toHaveLength(6);
    // The Grace Time starts over: a return from the background is not a drop that the user saw.
    expect(kit.attach.state().link).toMatchObject({ kind: 'suspect' });
    expect(noticeAt(kit)).toBeNull();
  });

  it('lets the user hurry a try that waits, and does not ask a try that runs twice', async () => {
    const { kit } = await lost();
    expect(kit.dialled).toHaveLength(2);
    kit.attach.reconnect();
    kit.attach.reconnect();
    await settle();
    expect(kit.dialled).toHaveLength(3);
  });

  it('does not watch a Connection that never opened', async () => {
    const kit = attachOn({ failLink: () => unreachable });
    kit.attach.containerLaidOut(PHONE);
    kit.attach.windowGridReported(GRID, PHONE);
    kit.clock.advance(GRID_SETTLE_MS * 2);
    await settle();
    expect(kit.attach.state().phase).toMatchObject({ kind: 'disconnected', reason: { kind: 'host-unreachable' } });
    await pass(kit, 60_000);
    expect(kit.dialled).toHaveLength(1);
  });
});

describe('the app going away and coming back', () => {
  it('changes nothing on the wire while it is in the background', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].commands.length = 0;

    kit.attach.lifecycleChanged('background');
    kit.attach.refreshSessions();
    kit.attach.capturePreviews(['work:0']);
    kit.attach.refreshTopology();
    kit.clock.advance(60_000);
    await settle();

    expect(kit.hosts[0].commands).toEqual([]);
  });

  it('writes nothing to a Surface while it is in the background', async () => {
    const kit = attachOn();
    await connected(kit);
    const surface = fakeSurface();
    kit.attach.surfaceForPane('%0', surface);
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    surface.written.length = 0;

    kit.attach.lifecycleChanged('background');
    kit.hosts[0].notify('%output %0 hello');
    kit.clock.advance(1000);
    await settle();

    expect(surface.written).toEqual([]);
  });

  it('carries on when the link survived, without reconnecting', async () => {
    const kit = attachOn();
    await connected(kit);

    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.opened).toHaveLength(1);
    expect(kit.said()).toContain('attach: back from the background; asking tmux');
    expect(kit.said()).toContain('attach: the link survived the background');
  });

  it('restores when tmux does not answer after the background, though the library says the link is open', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.attach.lifecycleChanged('background');
    kit.hosts[0].mute();
    kit.attach.lifecycleChanged('active');
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.clock.advance(EXEC_DEADLINE_MS);
    await settle();

    expect(kit.phases()).toContain('restoring');
    expect(kit.letGo.every((how) => how === 'discard')).toBe(true);
    expect(kit.said()).toContain('attach: tmux did not answer in 8 s; the link is dead');
  });

  it('carries on when tmux answers after the background behind a long run of Pane output', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.attach.lifecycleChanged('background');
    kit.hosts[0].hold('display-message');
    kit.attach.lifecycleChanged('active');
    await outputFor(kit, 2 * EXEC_DEADLINE_MS + 4000);
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.hosts[0].release();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.opened).toHaveLength(1);
    expect(kit.said()).toContain('attach: the link survived the background');
  });

  it('restores once when the link did not survive', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.attach.lifecycleChanged('background');
    // iOS suspended the app; the socket went and nobody was there to hear it.
    kit.hosts[0].dieQuietly();
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.phases()).toContain('restoring');
    kit.hosts[1].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('restores when the link drops in the background while the open still reads the Topology', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    // Connected is published before the open has read the Topology, so the
    // app can go away, and the link can drop, while that read is out.
    kit.hosts[0].hold('list-windows');
    await connected(kit);
    expect(kit.attach.state().phase.kind).toBe('connected');

    kit.attach.lifecycleChanged('background');
    kit.hosts[0].drop();
    await settle();
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.phases()).toContain('restoring');
    kit.hosts[1].accept();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('connected');
  });

  it('does not try a second time from the same source before it has connected', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost(), fakeHost()] });
    await connected(kit);

    kit.attach.lifecycleChanged('background');
    kit.hosts[0].dieQuietly();
    kit.attach.lifecycleChanged('active');
    await settle();
    // The restore never completes: the second Host refuses the attach.
    kit.hosts[1].refuse('no sessions');
    await settle();
    expect(kit.attach.state().phase.kind).toBe('disconnected');

    // Away and back again. The foreground source has had its one attempt.
    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.attach.state().phase.kind).toBe('disconnected');
    expect(kit.opened).toHaveLength(2);
  });

  it('forgets the attempts it has made once it is connected again', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].drop();
    await settle();
    await connected(kit, 1);
    expect(kit.attach.state().phase.kind).toBe('connected');

    // A second loss, which a record that never cleared would refuse to retry.
    kit.hosts[1].drop();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('reconnecting');
    expect(kit.opened).toHaveLength(3);
  });

  it('never reconnects for a reason other than a lost transport', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);

    kit.hosts[0].exit('server exited unexpectedly');
    await settle();
    kit.attach.lifecycleChanged('background');
    kit.attach.lifecycleChanged('active');
    await settle();

    expect(kit.attach.state().phase.kind).toBe('disconnected');
    expect(kit.opened).toHaveLength(1);
  });
});

describe('the Panes on screen', () => {
  it('routes output to the Pane it belongs to and nowhere else', async () => {
    const kit = attachOn();
    await connected(kit);
    const mine = fakeSurface();
    kit.attach.surfaceForPane('%0', mine);
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    mine.written.length = 0;

    kit.hosts[0].notify('%output %0 here');
    kit.hosts[0].notify('%output %9 elsewhere');
    await settle();

    const text = mine.written.map((each) => new TextDecoder().decode(each)).join('');
    expect(text).toContain('here');
    expect(text).not.toContain('elsewhere');
  });

  it('writes down how a Pane came to be painted, so a blank one can be read back', async () => {
    // The Log is the account a person carries away from a Pane that came up
    // blank. What it has to hold is the chain a paint depends on — the Attach
    // connecting, the Topology arriving, the Surface arriving and reporting,
    // the paint — each from the module that decided it, so that the link
    // which is missing can be seen missing.
    const kit = attachOn();
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();

    const said = kit.said();
    expect(said).toContain('attach: connecting to Dev Host (10.0.0.2:22) for work');
    expect(said).toContain('attach: phase connected');
    expect(said).toContain('control: → list-windows -t work -F <windows>#{window_id}\t#{window_index}\t#{window_active}\t#{window_panes}\t#{window_zoomed_flag}\t#{window_name}\t#{pane_current_command}');
    expect(said).toContain('topology: 1 window, active @0 #0; 1 pane: %0* 0,0 49x41');
    expect(said).toContain('attach: Surface for %0 arrived, not yet reported; no view for it yet');
    expect(said).toContain('pane %0: Surface arrived');
    expect(said).toContain('pane %0: not painting yet: no grid');
    expect(said).toContain('pane %0: grid 49x41 reported');
    expect(said).toContain('pane %0: repainting at 49x41');
    expect(said).toContain('pane %0: painted 0 lines at 41 rows, cursor 0,0');
  });

  it('lets a Pane be scrolled and typed into after its Connection has gone', async () => {
    // The screen keeps a Surface after a disconnect, and a finger still on it
    // reaches a fresh view with no Client. This ended the app on the iPhone.
    const kit = attachOn();
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    kit.hosts[0].exit('server exited unexpectedly');
    await settle();
    expect(kit.attach.state().phase.kind).toBe('disconnected');

    const view = kit.attach.view('%0');
    kit.clock.advance(5000);
    expect(() => view.scroll(3, GRID)).not.toThrow();
    expect(() => view.type(new TextEncoder().encode('a'))).not.toThrow();
    await settle();
  });

  it('never writes what was typed into the Log, only how much', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();

    kit.attach.view('%0').type(new TextEncoder().encode('hunter2'));
    await settle();

    const said = kit.said().join('\n');
    expect(said).toContain('control: → send-keys -t %0 -H (7 bytes)');
    expect(said).not.toContain('hunter2');
    expect(said).not.toContain('68756e');
  });

  it('re-creates a Pane view over the Surface it kept, after a replacement', async () => {
    // A reconnect is a replacement, so every view is let go with the Client it
    // was made against. The Surfaces belong to the screen and did not go
    // anywhere — so the Panes have to come back over them without the screen
    // re-mounting anything, or a reconnect leaves a live Connection painting
    // nothing.
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    const screen = fakeSurface();
    kit.attach.surfaceForPane('%0', screen);
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();

    kit.hosts[0].drop();
    await settle();
    screen.written.length = 0;
    await connected(kit, 1);
    await settle();

    expect(screen.written.length).toBeGreaterThan(0);
    kit.hosts[1].notify('%output %0 alive again');
    await settle();
    const text = screen.written.map((each) => new TextDecoder().decode(each)).join('');
    expect(text).toContain('alive again');
  });

  it('shows no line of trouble for a read while the Connection is gone, nor after it reconnects', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    kit.hosts[0].exit('server exited unexpectedly');
    await settle();
    kit.attach.view('%0').scroll(3, GRID);
    kit.clock.advance(5000);
    await settle();
    expect(kit.attach.state().trouble).toBeNull();

    kit.attach.reconnect();
    await connected(kit, 1);
    kit.clock.advance(1000);
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.attach.state().trouble).toBeNull();
  });

  it('keeps the layout and lets a long press select the kept rows after the Session ends', async () => {
    const host = fakeHost();
    host.answering('capture-pane', ['still here']);
    const kit = attachOn({ hosts: [host] });
    await connected(kit);
    const screen = fakeSurface();
    const copy = jest.spyOn(screen, 'showSelection');
    kit.attach.surfaceForPane('%0', screen, GRID);
    await settle();
    const layout = kit.attach.state().topology;
    const view = kit.attach.view('%0');
    host.exit('server exited unexpectedly');
    await settle();
    expect(kit.attach.state().topology).toBe(layout);
    expect(kit.attach.view('%0')).toBe(view);
    const before = host.commands.length;
    expect(view.beginSelection({ x: 10, y: 5 })).toBe(true);
    expect(copy).toHaveBeenCalledWith(expect.objectContaining({
      rows: [expect.objectContaining({ text: 'still here' })],
    }), { x: 10, y: 5 });
    view.scroll(1, GRID);
    expect(kit.attach.state().olderUnavailable).toBe(true);
    expect(host.commands).toHaveLength(before);
    expect(kit.attach.state().trouble).toBeNull();
  });

  it.each(['same', 'other Session', 'other server'])('reuses a Pane only on the same server and Session (%s)', async (destination) => {
    const server = fakeServer();
    const hosts = [fakeHost(server), fakeHost(server)];
    const kit = attachOn({ hosts });
    await connected(kit);
    hosts[0].notify('%session-changed $1 work');
    await settle();
    kit.attach.surfaceForPane('%0', fakeSurface(), GRID);
    await settle();
    const view = kit.attach.view('%0');
    hosts[0].drop();
    await settle();
    if (destination === 'other server') server.restart();
    hosts[1].accept();
    hosts[1].notify(destination === 'other Session' ? '%session-changed $2 work' : '%session-changed $1 work');
    await settle();
    expect(kit.attach.view('%0') === view).toBe(destination === 'same');
  });

  it('tells the person that a long press could not read the Pane when tmux refuses the read', async () => {
    const host = fakeHost();
    const kit = attachOn({ hosts: [host] });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    host.refuseCommand('capture-pane');

    kit.attach.view('%0').beginSelection({ x: 10, y: 5 });
    await settle();
    expect(kit.attach.state().trouble).toMatchObject({ text: SELECTION_READ_FAILED, note: true });

    // The Note went: a second failed press tells it again.
    kit.attach.dismissTrouble();
    kit.attach.view('%0').beginSelection({ x: 10, y: 5 });
    await settle();
    expect(kit.attach.state().trouble).toMatchObject({ text: SELECTION_READ_FAILED, note: true });
  });

  it('starts a new Connection with no line of trouble from the one before', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split, fakeHost()] });
    await connected(kit);
    split.refuseCommand('select-pane');
    kit.attach.selectPane('%2');
    await settle();
    expect(kit.attach.state().trouble?.text).toContain('select Pane');

    kit.hosts[0].drop();
    await connected(kit, 1);
    await settle();

    expect(kit.attach.state().trouble).toBeNull();
  });

  it('dates the line of trouble with the Clock, and takes it down when the user closes it', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    split.refuseCommand('select-pane');
    const failedAt = kit.clock.now();
    kit.attach.selectPane('%2');
    await settle();
    expect(kit.attach.state().trouble).toMatchObject({ at: failedAt });

    kit.attach.dismissTrouble();

    expect(kit.attach.state().trouble).toBeNull();
  });

  describe('the line of trouble, as an Event', () => {
    /** An Attach on a Window of two Panes, where tmux refuses to select %2. */
    async function refusingSelect() {
      const split = fakeHost();
      const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
      split.answering('list-panes', [
        `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
        `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
      ]);
      const kit = attachOn({ hosts: [split] });
      await connected(kit);
      split.refuseCommand('select-pane');
      return { kit, split };
    }
    const refuseAgain = async (kit: ReturnType<typeof attachOn>) => {
      kit.clock.advance(2000);
      kit.attach.selectPane('%2');
      await settle();
    };

    it('stays when a Pane paints, and the same words again keep their time', async () => {
      const { kit } = await refusingSelect();
      const failedAt = kit.clock.now();
      kit.attach.selectPane('%2');
      await settle();

      await painted(kit);
      expect(kit.attach.state().paintedOnce).toBe(true);
      expect(kit.attach.state().trouble).toMatchObject({ at: failedAt });

      await refuseAgain(kit);
      expect(kit.attach.state().trouble).toMatchObject({ at: failedAt });
    });

    it('does not come back with the same words after the user closed it, and comes back with other words', async () => {
      const { kit, split } = await refusingSelect();
      kit.attach.selectPane('%2');
      await settle();
      kit.attach.dismissTrouble();

      await refuseAgain(kit);
      expect(kit.attach.state().trouble).toBeNull();

      split.refuseCommand('list-windows');
      await kit.attach.split('right');
      expect(kit.attach.state().trouble?.text).toContain('the Host refused list-windows');
    });
  });

  it('takes the line of trouble down when the Connection ends, so only the Cover says what went wrong', async () => {
    const split = fakeHost();
    const LAYOUT = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
    split.answering('list-panes', [
      `0\t%0\tzsh\t1\t/home/user\t${LAYOUT}`,
      `1\t%2\tzsh\t0\t/home/user\t${LAYOUT}`,
    ]);
    const kit = attachOn({ hosts: [split] });
    await connected(kit);
    split.refuseCommand('select-pane');
    kit.attach.selectPane('%2');
    await settle();
    expect(kit.attach.state().trouble?.text).toContain('select Pane');

    kit.hosts[0].drop();
    await settle();

    expect(kit.attach.state()).toMatchObject({ phase: { kind: 'reconnecting' }, trouble: null });
  });

  it('shows no line of trouble from a read made while it was reconnecting', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    kit.hosts[0].drop();
    await settle();
    expect(kit.attach.state().phase.kind).toBe('reconnecting');
    kit.attach.view('%0').scroll(3, GRID);
    kit.clock.advance(5000);
    await settle();
    expect(kit.attach.state().trouble).toBeNull();

    await connected(kit, 1);
    kit.clock.advance(1000);
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(kit.attach.state().trouble).toBeNull();
  });

  it('takes a Surface together with the grid it reported before this Attach existed', async () => {
    // A Surface says its grid once per size. An Attach introduced to one that
    // has been on screen a while — the one this screen belonged to was
    // replaced underneath it — would otherwise wait for a report that went to
    // its predecessor, and paint nothing.
    const kit = attachOn();
    await connected(kit);
    const surface = fakeSurface();

    kit.attach.surfaceForPane('%0', surface, GRID);
    await settle();

    expect(surface.written.length).toBeGreaterThan(0);
  });

  it('keeps a Surface whose Pane leaves the Topology and comes back', async () => {
    // React folds two Topologies published in one turn into one render, so a
    // Pane that left and returned between them keeps the Surface it had. The
    // Attach used to forget that Surface with the Pane, leaving a mounted
    // Surface no view would ever paint or raise a keyboard on.
    const kit = attachOn();
    await connected(kit);
    const surface = fakeSurface();
    kit.attach.surfaceForPane('%0', surface, GRID);
    await settle();

    kit.hosts[0].answering('list-panes', ['0\t%7\tzsh\t1\t/home/user\tb25d,49x41,0,0,7']);
    kit.hosts[0].notify('%window-add @1');
    await settle();
    expect(kit.attach.state().topology.panes.map((pane) => pane.id)).toEqual(['%7']);

    kit.hosts[0].answering('list-panes', ['0\t%0\tzsh\t1\t/home/user\tb25d,49x41,0,0,0']);
    kit.hosts[0].notify('%window-add @2');
    await settle();
    expect(kit.attach.state().topology.panes.map((pane) => pane.id)).toEqual(['%0']);
    surface.written.length = 0;

    kit.hosts[0].notify('%output %0 back again');
    await settle();
    const text = surface.written.map((each) => new TextDecoder().decode(each)).join('');
    expect(text).toContain('back again');
  });

  it('resyncs a Pane that is given a Surface again', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface());
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();

    // Home, and back: the screen unmounts and mounts a new Surface while the
    // Attach stays up.
    kit.attach.surfaceForPane('%0', null);
    const second = fakeSurface();
    kit.attach.surfaceForPane('%0', second);
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();

    expect(second.written.length).toBeGreaterThan(0);
  });
});

describe('another Client resizing the Window', () => {
  /** The laptop typed last, so tmux gave the Window its 115x72. */
  const LAPTOP_TOOK_IT = '%layout-change @0 b25d,115x72,0,0,0 b25d,115x72,0,0,0 *';

  async function painted() {
    const kit = attachOn();
    await connected(kit);
    const surface = fakeSurface();
    kit.attach.surfaceForPane('%0', surface);
    kit.attach.paneGridReported('%0', GRID);
    kit.clock.advance(1000);
    await settle();
    return { kit, surface, since: kit.hosts[0].commands.length };
  }

  it('repaints every Pane when the Window changes size', async () => {
    const { kit, since } = await painted();

    kit.hosts[0].notify(LAPTOP_TOOK_IT);
    await settle();

    expect(kit.hosts[0].commands.slice(since)).toEqual(expect.arrayContaining([
      expect.stringContaining(" ; 'capture-pane'"),
    ]));
  });

  it('takes the Window back when the phone is typed on', async () => {
    const { kit } = await painted();
    kit.hosts[0].notify(LAPTOP_TOOK_IT);
    await settle();
    const before = kit.hosts[0].commands.length;

    kit.attach.view('%0').type(new TextEncoder().encode('a'));
    await settle();

    const after = kit.hosts[0].commands.slice(before).join('\n');
    expect(after).toContain("'select-window'");
    expect(after).toContain("'refresh-client' '-C' '49x41'");
  });

  it('leaves the Window alone when it is already the phone’s size', async () => {
    const { kit, since } = await painted();

    kit.attach.view('%0').type(new TextEncoder().encode('a'));
    await settle();

    expect(kit.hosts[0].verbs().slice(since)).not.toContain('select-window');
  });
});


describe('the current Topic belongs to the Attach', () => {
  const topic = (id: string): TopicDetail => ({ id: id as TopicId, label: id, note: null,
    state: 'live', sessions: [], agentPanes: [] });
  const destination = (sessionName: string, id: string) => ({ sessionName, topic: { id: id as TopicId, seed: topic(id) } });

  it('keeps the current Session and Topic unchanged after a plain same-Session pick', async () => {
    const kit = attachOn({ topicId: 'a' });
    await connected(kit);
    await kit.attach.switchSession(destination('play', 'a'));
    await settle();
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.wrote).toContain('last place host-1 play a');
    kit.hosts[0].commands.length = 0;
    const before = kit.attach.state();
    const writes = kit.wrote.length;
    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();
    expect(kit.attach.state()).toBe(before);
    expect(kit.wrote).toHaveLength(writes);
    expect(kit.hosts[0].commands).toHaveLength(0);
  });

  it('keeps the Topic for a plain sibling pick and clears it for an unrelated Session', async () => {
    const detail = { ...topic('a'), sessions: [{ id: '$2' as import('@/topics/environment').SessionId, name: 'play', windows: [] }] };
    const kit = attachOn({ topicId: 'a', followTopic: topicFeeds({ kind: 'shown', topic: detail }).follow });
    kit.attach.showTopic();
    await connected(kit);
    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    await settle();
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.wrote.at(-1)).toBe('last place host-1 play a');
    await kit.attach.switchSession({ sessionName: 'unrelated', topic: null });
    await settle();
    expect(kit.attach.state().topic).toBeNull();
    expect(kit.wrote.at(-1)).toBe('last place host-1 unrelated no Topic');
  });

  it('writes the Last Opened at each arrival: a connect, a new Session in the Topic, a new Topic in the Session', async () => {
    const kit = attachOn({ topicId: 'a' });
    expect(kit.lastOpened).toEqual([]);
    await connected(kit);
    await kit.attach.switchSession(destination('play', 'a'));
    await kit.attach.switchSession(destination('play', 'b'));
    await kit.attach.switchSession({ sessionName: 'unrelated', topic: null });
    await settle();
    expect(kit.lastOpened).toEqual([
      'host-1 Topic a in work', 'host-1 Topic a in play', 'host-1 Topic b in play', 'host-1 Session unrelated in unrelated',
    ]);
    await kit.attach.newWindow();
    await settle();
    expect(kit.lastOpened).toHaveLength(4);
  });

  it('sets an explicit Topic on the current Session', async () => {
    const kit = attachOn({ topicId: 'a' });
    await connected(kit);
    await kit.attach.switchSession(destination('work', 'b'));
    await settle();
    expect(kit.attach.state().topic?.id).toBe('b');
    expect(kit.wrote.at(-1)).toBe('last place host-1 work b');
  });

  it('keeps the Session and Topic when membership has not loaded, then permits a pick once a push loads it', async () => {
    const detail = { ...topic('a'), sessions: [{ id: '$2' as import('@/topics/environment').SessionId, name: 'play', windows: [] }] };
    const feeds = topicFeeds({ kind: 'failed', error: 'Host is unavailable' });
    const kit = attachOn({ topicId: 'a', followTopic: feeds.follow });
    kit.attach.showTopic();
    await connected(kit);
    const writes = kit.wrote.length;
    await expect(kit.attach.switchSession({ sessionName: 'play', topic: null })).rejects.toThrow('Topic has not loaded');
    expect(kit.attach.state().sessionName).toBe('work');
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.wrote).toHaveLength(writes);
    feeds.live()[0].onRead({ kind: 'shown', topic: detail });
    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.wrote.at(-1)).toBe('last place host-1 play a');
  });

  it('follows the new Topic after a switch, and drops the pushes of a subscription that has ended', async () => {
    const feeds = topicFeeds();
    const kit = attachOn({ topicId: 'a', followTopic: feeds.follow });
    kit.attach.showTopic();
    await connected(kit);
    await kit.attach.switchSession(destination('work', 'b'));
    kit.attach.refreshTopic();
    expect(feeds.held.map((feed) => [feed.topicId, feed.stopped])).toEqual([['a', true], ['b', true], ['b', false]]);
    feeds.held[2].onRead({ kind: 'shown', topic: { ...topic('b'), label: 'Saved title' } });
    feeds.held[0].onRead({ kind: 'shown', topic: topic('a') });
    feeds.held[1].onRead({ kind: 'shown', topic: { ...topic('b'), label: 'Old title' } });
    await settle();
    expect(kit.attach.state().topic?.id).toBe('b');
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('Saved title');
  });

  it('follows the shown Topic once the user accepts a changed Host key', async () => {
    const feeds = topicFeeds();
    const options: Parameters<typeof attachOn>[0] = {
      hosts: [fakeHost(), fakeHost()], topicId: 'a', followTopic: feeds.follow,
    };
    const kit = attachOn(options);
    kit.attach.showTopic();
    await connected(kit);
    feeds.live()[0].onRead({ kind: 'shown', topic: { ...topic('a'), label: 'First' } });

    options.verdict = { kind: 'changed', stored: 'old' };
    kit.hosts[0].drop();
    await settle();
    kit.hosts[1].accept();
    await settle();
    kit.attach.refreshTopic();
    expect(feeds.held).toHaveLength(1);
    expect(feeds.live()).toHaveLength(0);
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('First');

    await kit.attach.acceptHostKey();
    expect(feeds.live().map((feed) => feed.topicId)).toEqual(['a']);
    feeds.live()[0].onRead({ kind: 'shown', topic: { ...topic('a'), label: 'Updated' } });
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('Updated');
  });

  it('holds a subscription only while a screen shows the Topic of a connected Attach', async () => {
    const feeds = topicFeeds();
    const kit = attachOn({ topicId: 'a', followTopic: feeds.follow, hosts: [fakeHost(), fakeHost()] });
    const header = kit.attach.showTopic();
    expect(feeds.held).toHaveLength(0);
    await connected(kit);
    expect(feeds.live().map((feed) => feed.topicId)).toEqual(['a']);
    feeds.live()[0].onRead({ kind: 'shown', topic: { ...topic('a'), label: 'First' } });
    expect(kit.attach.state().topic?.view).toEqual({ kind: 'shown', topic: { ...topic('a'), label: 'First' } });

    // A second screen shares the subscription; it ends when the last one stops showing the Topic.
    const webView = kit.attach.showTopic();
    expect(feeds.held).toHaveLength(1);
    header();
    header();
    expect(feeds.live()).toHaveLength(1);
    webView();
    expect(feeds.live()).toHaveLength(0);
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('First');

    // Shown again, it subscribes again and keeps the last Topic until the first push.
    const again = kit.attach.showTopic();
    expect(feeds.live()).toHaveLength(1);
    expect(kit.attach.state().topic?.view).toEqual({ kind: 'loading', last: { ...topic('a'), label: 'First' } });

    // A new Connection is followed afresh, on its own Host Server.
    kit.hosts[0].drop();
    await settle();
    expect(feeds.live()).toHaveLength(0);
    kit.hosts[1].accept();
    await settle();
    expect(feeds.live()).toHaveLength(1);
    expect(feeds.held).toHaveLength(3);

    await kit.attach.close();
    expect(feeds.live()).toHaveLength(0);
    again();
  });

  it('refuses a superseded switch while keeping a later unsolicited Session', async () => {
    const kit = attachOn();
    await connected(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const change = kit.attach.switchSession(destination('play', 'b'));
    await expect(kit.attach.switchSession(destination('other', 'c'))).rejects.toThrow('already in progress');
    host.notify('%session-changed $2 play');
    expect(kit.attach.state().topic?.id).toBe('b');
    host.notify('%session-changed $3 elsewhere');
    host.release();
    await expect(change).rejects.toThrow('Host changed Session');
    await settle();
    expect(kit.attach.state().sessionName).toBe('elsewhere');
    expect(kit.attach.state().topic).toBeNull();
    expect(kit.wrote.filter((line) => line === 'last place host-1 play b')).toHaveLength(1);
    expect(kit.wrote.at(-1)).toBe('last place host-1 elsewhere no Topic');
  });

  it('keeps the latest Session but refuses a switch superseded before returning to that Session', async () => {
    const kit = attachOn();
    await connected(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const change = kit.attach.switchSession(destination('play', 'b'));
    host.notify('%session-changed $2 play');
    host.notify('%session-changed $3 elsewhere');
    host.notify('%session-changed $2 play');
    expect(kit.attach.state().sessionName).toBe('play');
    host.release();
    await expect(change).rejects.toThrow('Host changed Session');
    expect(kit.attach.state().topic).toBeNull();
  });

  it('does not overwrite a newer notification when the requested notification is absent', async () => {
    const kit = attachOn();
    await connected(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const change = kit.attach.switchSession(destination('play', 'b'));
    host.notify('%session-changed $3 elsewhere');
    host.release();
    await expect(change).rejects.toThrow('Host changed Session');
    expect(kit.attach.state().sessionName).toBe('elsewhere');
  });

  it('refuses a dependent Window action after the Session changes during Topology refresh', async () => {
    const kit = attachOn();
    await connected(kit);
    const host = kit.hosts[0];
    host.hold('list-windows');
    const pickWindow = kit.attach.switchSession(destination('play', 'b')).then(() => kit.attach.selectWindow('@7'));
    await settle();
    expect(kit.attach.state().sessionName).toBe('play');
    host.notify('%session-changed $3 elsewhere');
    host.release();
    await expect(pickWindow).rejects.toThrow('Host changed Session');
    expect(kit.attach.state().sessionName).toBe('elsewhere');
    expect(host.commands.some((command) => command.includes("'select-window'") && command.includes(':7'))).toBe(false);
  });

  it('refuses a dependent Window action when close ends the Attach during Topology refresh', async () => {
    const kit = attachOn();
    await connected(kit);
    const host = kit.hosts[0];
    host.hold('list-windows');
    const pickWindow = kit.attach.switchSession(destination('play', 'b')).then(() => kit.attach.selectWindow('@7'));
    const refused = expect(pickWindow).rejects.toThrow('Attach changed');
    await settle();
    expect(kit.attach.state().sessionName).toBe('play');
    await kit.attach.close();
    host.release();
    await refused;
    expect(kit.attach.state().phase.kind).toBe('closed');
    expect(kit.attach.state().trouble).toBeNull();
    expect(host.commands.some((command) => command.includes("'select-window'") && command.includes(':7'))).toBe(false);
  });

  it('keeps a confirmed destination if the following Topology read fails', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].refuseCommand('list-windows');
    await kit.attach.switchSession(destination('play', 'b'));
    expect(kit.attach.state().sessionName).toBe('play');
    expect(kit.attach.state().topic?.id).toBe('b');
    expect(kit.attach.state().trouble).not.toBeNull();
    expect(kit.attach.state().topology.activePane).toBeUndefined();
  });

  it('reconnects and persists the latest destination', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await connected(kit);
    await kit.attach.switchSession(destination('play', 'b'));
    kit.hosts[0].drop();
    await connected(kit, 1);
    await settle();
    expect(kit.hosts[1].attachCommand).toContain('play');
    expect(kit.wrote.at(-1)).toBe('last place host-1 play b');
  });

  it('finishes queued arrival writes before close returns', async () => {
    const kit = attachOn();
    await connected(kit);
    let release!: () => void;
    kit.store.rememberSession = () => new Promise<void>((resolve) => { release = resolve; });
    await kit.attach.switchSession(destination('work', 'b'));
    await settle();
    let closed = false;
    const closing = kit.attach.close().then(() => { closed = true; });
    await settle();
    expect(closed).toBe(false);
    release();
    await closing;
    expect(kit.wrote.at(-1)).toBe('last place host-1 work b');
  });
});


describe('the current Session keeps its identity through a rename', () => {
  const topic = (label: string): TopicDetail => ({ id: 'a' as TopicId, label, note: null,
    state: 'live', sessions: [], agentPanes: [] });
  const destination = { sessionName: 'play', topic: { id: 'b' as TopicId, seed: null } };

  async function observed(kit: ReturnType<typeof attachOn>) {
    await connected(kit);
    kit.hosts[0].notify('%session-changed $1 work');
    await settle();
  }

  it.each(['before', 'after'])('keeps its Topic and Pane when identity arrives %s opening resolves', async (timing) => {
    const kit = attachOn({ topicId: 'a', followTopic: topicFeeds({ kind: 'shown', topic: topic('Title') }).follow });
    listOtherWindow(kit.hosts[0], 7);
    kit.attach.showTopic();
    const host = kit.hosts[0];
    if (timing === 'before') {
      kit.attach.containerLaidOut(PHONE);
      kit.attach.windowGridReported(GRID, PHONE);
      kit.clock.advance(GRID_SETTLE_MS * 2);
      await settle();
      host.accept();
      host.notify('%session-changed $1 work');
      host.notify('%session-renamed $1 Before');
      await settle();
    } else {
      await observed(kit);
    }
    const view = kit.attach.view('%0');
    host.notify('%session-renamed $1 Short');
    await settle();
    expect(kit.attach.state().sessionName).toBe('Short');
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('Title');
    expect(kit.attach.state().topology.activePane).toMatchObject({ id: '%0', command: 'zsh' });
    expect(kit.attach.view('%0')).toBe(view);
    expect(kit.wrote.at(-1)).toBe('last place host-1 Short a');
    expect(kit.lastOpened.at(-1)).toBe('host-1 Topic a in Short');
    if (timing === 'before') expect(kit.wrote).not.toContain('last place host-1 work a');
    host.commands.length = 0;
    await kit.attach.selectWindow('@7');
    await kit.attach.split('right');
    await kit.attach.newWindow();
    kit.attach.setZoom(false);
    await settle();
    const sessionCommands = host.commands.filter((line) =>
      ['list-windows', 'list-panes', 'select-window', 'split-window', 'new-window', 'resize-pane'].includes(verbOf(line)));
    expect(sessionCommands.length).toBeGreaterThan(4);
    expect(sessionCommands.every((line) => line.includes('$1'))).toBe(true);
    await kit.attach.close();
  });

  it('publishes tmux’s id of the Session once tmux names it, and keeps it through a rename', async () => {
    const kit = attachOn({ topicId: 'a' });
    expect(kit.attach.state().sessionId).toBeNull();
    await observed(kit);
    expect(kit.attach.state().sessionId).toBe('$1');
    kit.hosts[0].notify('%session-renamed $1 Short');
    await settle();
    expect(kit.attach.state()).toMatchObject({ sessionName: 'Short', sessionId: '$1' });
    await kit.attach.close();
  });

  it('refreshes the Sessions list without moving on a sibling rename', async () => {
    const kit = attachOn({ topicId: 'a' });
    await observed(kit);
    const host = kit.hosts[0];
    const wrote = [...kit.wrote];
    host.answering('list-sessions', ['work\t1', 'Other\t1']);
    host.notify('%session-renamed $2 Other');
    await settle();
    expect(kit.attach.state().sessionName).toBe('work');
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.attach.state().sessions?.map((session) => session.name)).toEqual(['work', 'Other']);
    expect(kit.wrote).toEqual(wrote);
    await kit.attach.close();
  });

  it('keeps the program and ID target during a held Topology read and rename', async () => {
    const kit = attachOn({ topicId: 'a' });
    await observed(kit);
    const host = kit.hosts[0];
    const view = kit.attach.view('%0');
    host.commands.length = 0;
    host.hold('list-windows');
    kit.attach.refreshTopology();
    host.notify('%session-renamed $1 Short');
    host.release();
    await settle();
    expect(host.commands.filter((line) => ['list-windows', 'list-panes'].includes(verbOf(line)))
      .every((line) => line.includes('$1'))).toBe(true);
    expect(kit.attach.state().topology.activePane?.command).toBe('zsh');
    expect(kit.attach.view('%0')).toBe(view);
    await kit.attach.close();
  });

  it('keeps the active Pane when an initial name read finishes empty after identity and rename arrive', async () => {
    const kit = attachOn({ topicId: 'a' });
    await connected(kit);
    const host = kit.hosts[0];
    const view = kit.attach.view('%0');
    const since = kit.seen.length;
    host.hold('list-windows');
    kit.attach.refreshTopology();
    host.notify('%session-changed $1 work');
    host.notify('%session-renamed $1 Short');
    host.answering('list-windows', (line) => line.includes("'work'") ? [] : ['@0\t0\t1\t2\t0\tshell\tzsh']);
    host.release();
    await settle();
    expect(kit.attach.state().sessionName).toBe('Short');
    expect(kit.attach.state().topology.activePane?.id).toBe('%0');
    expect(kit.seen.slice(since).every((state) => state.topology.activePane?.id === '%0')).toBe(true);
    expect(kit.attach.view('%0')).toBe(view);
    await kit.attach.close();
  });

  it('targets Pane selection by the current Session ID after a rename', async () => {
    const kit = attachOn();
    await observed(kit);
    const host = kit.hosts[0];
    host.answering('list-windows', ['@0\t0\t1\t2\t1\tshell\tzsh']);
    host.answering('list-panes', [
      '0\t%0\tzsh\t1\t/home/user\tb25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]',
      '1\t%2\tvim\t0\t/home/user\tb25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]',
    ]);
    kit.attach.refreshTopology();
    await settle();
    host.notify('%session-renamed $1 Short');
    expect(kit.attach.selectPane('%2')).toBe('now');
    await settle();
    expect(host.commands.find((line) => verbOf(line) === 'select-pane')).toContain('$1:0.1');
    expect(kit.attach.state().topology.activePane?.command).toBe('vim');
    await kit.attach.close();
  });

  it.each(['command reply', 'settlement'])('accepts a confirmed switch renamed during %s', async (when) => {
    const kit = attachOn({ topicId: 'a' });
    listOtherWindow(kit.hosts[0], 7);
    await observed(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    if (when === 'settlement') host.hold('list-windows');
    const switching = kit.attach.switchSession(destination).then(() => kit.attach.selectWindow('@7'));
    host.notify('%session-changed $2 play');
    if (when === 'settlement') {
      host.release('switch-client');
      await settle();
    }
    host.notify('%session-renamed $2 Final');
    host.release();
    await expect(switching).resolves.toBe('now');
    await settle();
    expect(kit.attach.state().sessionName).toBe('Final');
    expect(kit.attach.state().topic?.id).toBe('b');
    expect(kit.wrote.at(-1)).toBe('last place host-1 Final b');
    expect(host.commands.some((line) => verbOf(line) === 'select-window' && line.includes('$2:7'))).toBe(true);
    await kit.attach.close();
  });

  it('does not confirm or redirect a pending switch from a rename before confirmation', async () => {
    const kit = attachOn({ topicId: 'a' });
    await observed(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const switching = kit.attach.switchSession(destination);
    host.notify('%session-renamed $2 Final');
    expect(kit.attach.state().sessionName).toBe('work');
    expect(kit.attach.state().topic?.id).toBe('a');
    host.notify('%session-changed $2 Final');
    host.release();
    await expect(switching).rejects.toThrow('Host changed Session');
    expect(kit.attach.state().topic).toBeNull();
    await kit.attach.close();
  });

  it('rejects a different Session ID even when its name matches the confirmed destination', async () => {
    const kit = attachOn();
    await observed(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const switching = kit.attach.switchSession(destination);
    host.notify('%session-changed $2 play');
    host.notify('%session-changed $3 play');
    host.release();
    await expect(switching).rejects.toThrow('Host changed Session');
    await kit.attach.close();
  });

  it('forgets the previous ID when a switch has no confirmation notification', async () => {
    const kit = attachOn();
    listOtherWindow(kit.hosts[0], 7);
    await observed(kit);
    const host = kit.hosts[0];
    await kit.attach.switchSession(destination);
    host.notify('%session-renamed $1 Old');
    await settle();
    expect(kit.attach.state().sessionName).toBe('play');
    expect(kit.wrote.at(-1)).toBe('last place host-1 play b');
    host.commands.length = 0;
    await kit.attach.selectWindow('@7');
    expect(host.commands.find((line) => verbOf(line) === 'select-window')).toContain('play:7');
    await kit.attach.close();
  });

  it('reconnects by the observed name and accepts a fresh ID while ignoring the old Connection', async () => {
    const kit = attachOn({ topicId: 'a', hosts: [fakeHost(), fakeHost()] });
    await observed(kit);
    const [old, fresh] = kit.hosts;
    old.notify('%session-renamed $1 Short');
    await settle();
    kit.attach.lifecycleChanged('background');
    old.drop();
    const writes = [...kit.wrote];
    old.notify('%session-renamed $1 Disconnected');
    old.notify('%session-changed $9 Stale');
    await settle();
    expect(kit.attach.state().sessionName).toBe('Short');
    expect(kit.wrote).toEqual(writes);
    kit.attach.lifecycleChanged('active');
    await connected(kit, 1);
    expect(fresh.attachCommand).toContain('Short');
    expect(fresh.commands.filter((line) => verbOf(line) === 'list-windows').every((line) => line.includes("'Short'"))).toBe(true);
    fresh.notify('%session-renamed $1 Reused-by-sibling');
    expect(kit.attach.state().sessionName).toBe('Short');
    fresh.notify('%session-changed $7 Short');
    old.notify('%session-renamed $7 Old-connection');
    old.notify('%session-changed $8 Wrong');
    fresh.notify('%session-renamed $7 Final');
    await settle();
    expect(kit.attach.state().sessionName).toBe('Final');
    expect(kit.attach.state().topic?.id).toBe('a');
    expect(kit.wrote.at(-1)).toBe('last place host-1 Final a');
    await kit.attach.close();
  });

  it('rejects a pending switch on Connection loss before a delayed reply', async () => {
    const kit = attachOn({ hosts: [fakeHost(), fakeHost()] });
    await observed(kit);
    const host = kit.hosts[0];
    host.hold('switch-client');
    const switching = kit.attach.switchSession(destination);
    const refused = expect(switching).rejects.toThrow();
    host.notify('%session-changed $2 play');
    kit.attach.lifecycleChanged('background');
    host.drop();
    host.notify('%session-renamed $2 Stale');
    host.release();
    await refused;
    expect(kit.attach.state().sessionName).toBe('play');
    await kit.attach.close();
  });

  it('keeps rename writes ordered and keeps following the Topic through them', async () => {
    const feeds = topicFeeds();
    const kit = attachOn({ topicId: 'a', followTopic: feeds.follow });
    kit.attach.showTopic();
    await observed(kit);
    let release!: () => void;
    const remember = kit.store.rememberSession;
    kit.store.rememberSession = jest.fn().mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }))
      .mockImplementation(remember);
    kit.hosts[0].notify('%session-renamed $1 Short');
    await settle();
    kit.hosts[0].notify('%session-renamed $1 Final');
    await settle();
    expect(kit.wrote.at(-1)).toBe('last place host-1 work a');
    expect(feeds.held).toHaveLength(1);
    feeds.held[0].onRead({ kind: 'shown', topic: topic('Old title') });
    feeds.held[0].onRead({ kind: 'shown', topic: topic('Fresh title') });
    await settle();
    release();
    await kit.attach.close();
    expect(kit.wrote.filter((line) => line.startsWith('last place'))).toEqual([
      'last place host-1 work a', 'last place host-1 Short a', 'last place host-1 Final a',
    ]);
    expect(kit.attach.state().sessionName).toBe('Final');
    expect(lastTopic(kit.attach.state().topic!.view)?.label).toBe('Fresh title');
  });
});

describe('typed keys and a Connection that breaks', () => {
  const type = (kit: ReturnType<typeof attachOn>, text: string) =>
    kit.attach.view('%0').type(new TextEncoder().encode(text));

  /** An Attach with a Pane on screen, on a server that two links reach. */
  async function typing() {
    const server = fakeServer();
    const hosts = [fakeHost(server), fakeHost(server), fakeHost(server)];
    const kit = attachOn({ hosts });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface(), GRID);
    await settle();
    return { kit, server, hosts };
  }

  async function reconnected(kit: ReturnType<typeof attachOn>, at: number): Promise<void> {
    kit.hosts[at - 1].drop();
    await settle();
    kit.hosts[at].accept();
    await settle();
  }

  it('types a key once when the reply to its line was lost', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].mute();
    type(kit, 'abc');
    await settle();
    expect(server.typed()).toBe('abc');

    await reconnected(kit, 1);
    expect(server.typed()).toBe('abc');
    expect(kit.attach.state().input).toEqual([]);
  });

  it('types a key once when its line never reached tmux', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    type(kit, 'abc');
    await settle();
    expect(server.typed()).toBe('');

    await reconnected(kit, 1);
    expect(server.typed()).toBe('abc');
  });

  it('types the keys of a break after the reconnect, behind the one that was in flight', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    type(kit, 'abc');
    await settle();
    hosts[0].drop();
    await settle();
    expect(kit.attach.state().phase.kind).not.toBe('connected');
    type(kit, 'def');
    kit.attach.view('%0').press('Left');
    type(kit, 'g');

    kit.hosts[1].accept();
    await settle();
    expect(server.typed()).toBe('abcdef<Left>g');
    expect(kit.attach.state().input).toEqual([]);
  });

  it('does not type a line of the lost Connection that arrives late', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    type(kit, 'abc');
    await settle();
    await reconnected(kit, 1);
    expect(server.typed()).toBe('abc');

    hosts[0].release();
    expect(server.typed()).toBe('abc');
  });

  it('drops the entire unsafe queue without a preview or a Send action', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, 'rm -rf x');
    kit.attach.view('%0').press('Enter');
    kit.hosts[1].accept();
    await settle();

    expect(server.typed()).toBe('');
    expect(kit.attach.state().input).toEqual([
      {
        kind: 'lost', at: kit.clock.now(), paneId: '%0', count: 9, paste: false,
      },
    ]);
    expect(kit.attach.heldInput('%0', 'send')).toBe(false);
    await settle();
    expect(server.typed()).toBe('');
  });

  it('cannot move dropped keys to the Draft or deliver their late copy', async () => {
    const { kit, server, hosts } = await typing();
    kit.attach.composer.edit('%0', 'echo ');
    hosts[0].hold('if-shell');
    type(kit, 'hi\r');
    await settle();
    await reconnected(kit, 1);
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 3 }]);
    expect(kit.attach.heldInput('%0', 'compose')).toBe(false);
    expect(kit.attach.composer.draft('%0').text).toBe('echo ');

    hosts[0].release();
    type(kit, 'x');
    await settle();
    expect(server.typed()).toBe('x');
  });

  it('does not type a late line with discarded keys when the burn was lost with its Connection', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    kit.attach.view('%0').press('Enter');
    await settle();
    hosts[1].hold('if-shell');
    await reconnected(kit, 1);
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 1 }]);
    await reconnected(kit, 2);
    hosts[0].release();
    hosts[1].release();
    await settle();
    expect(server.typed()).toBe('');
  });

  it('lets later typing pass a held Composer message and only returns that message to the Draft', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('set-buffer');
    kit.attach.composer.edit('%0', 'echo');
    await kit.attach.composer.send('%0');
    await settle();
    await reconnected(kit, 1);
    type(kit, 'new');
    await settle();
    expect(server.typed()).toBe('new');
    expect(kit.attach.state().input).toMatchObject([{ kind: 'held', preview: 'echo⏎', message: true }]);
    expect(kit.attach.heldInput('%0', 'compose')).toBe(true);
    expect(kit.attach.composer.draft('%0')).toMatchObject({ text: 'echo', phase: { kind: 'idle' } });
    expect(kit.attach.composer.pending('%0')).toEqual([]);
  });

  it('sends a Composer message once when the reply to its line was lost, and clears the Draft when tmux confirms it', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    kit.attach.composer.edit('%0', 'make\nmake install');
    await kit.attach.composer.send('%0');
    await settle();
    hosts[0].mute();
    hosts[0].release();
    expect(server.typed()).toBe('make\nmake install<Enter>');
    expect(kit.attach.composer.draft('%0')).toMatchObject({ text: '', phase: { kind: 'idle' } });
    expect(kit.attach.composer.pending('%0')).toMatchObject([{ text: 'make\nmake install' }]);

    await reconnected(kit, 1);
    expect(server.typed()).toBe('make\nmake install<Enter>');
    expect(kit.attach.state().input).toEqual([]);
    expect(server.buffers()).toEqual([]);
    expect(kit.attach.composer.draft('%0')).toMatchObject({ text: '', phase: { kind: 'idle' } });
    expect(kit.attach.composer.pending('%0')).toEqual([]);
  });

  it('keeps the Draft of a message that the Lane discards, and it can be sent again', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    kit.attach.composer.edit('%0', 'deploy');
    await kit.attach.composer.send('%0');
    server.restart();
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().input).toMatchObject([{ kind: 'discarded', preview: 'deploy⏎', message: true }]);
    expect(kit.attach.composer.draft('%0')).toMatchObject({
      text: 'deploy',
      phase: { kind: 'idle' },
      message: 'Not sent: tmux started again on the Host. The Draft is kept.',
    });
    expect(server.typed()).toBe('');

    await kit.attach.composer.send('%0');
    await settle();
    expect(server.typed()).toBe('deploy<Enter>');
    expect(kit.attach.composer.draft('%0').text).toBe('');
  });

  it('moves the Draft of a message for a gone Pane into the Draft of the active Pane', async () => {
    const { kit, server } = await typing();
    kit.attach.composer.edit('%0', 'echo');
    kit.attach.composer.edit('%5', 'deploy');
    await kit.attach.composer.send('%5');
    await settle();
    expect(kit.attach.state().input).toMatchObject([{ kind: 'discarded', paneId: '%5', reason: 'pane-gone', message: true }]);

    expect(kit.attach.discardedInput('%5', 'compose')).toBe(true);
    expect(kit.attach.composer.draft('%0').text).toBe('echo\ndeploy');
    expect(kit.attach.composer.draft('%5').text).toBe('');
    expect(kit.attach.state().input).toEqual([]);
    expect(server.typed()).toBe('');
  });

  it('clears the Pane in one line: C-l, the wait for the redraw, then the Scrollback', async () => {
    const { kit, server } = await typing();
    const jumped = jest.spyOn(kit.attach.view('%0'), 'jumpToLatest');
    type(kit, 'ls');
    kit.attach.clearPane();
    await settle();
    expect(server.typed()).toBe('ls<C-l><clear-history>');
    expect(kit.hosts[0].commands.join('\n')).toContain("'run-shell' 'sleep 0.25'");
    expect(jumped).toHaveBeenCalledTimes(1);
  });

  it('clears once when the reply to its line was lost', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].mute();
    kit.attach.clearPane();
    await settle();
    await reconnected(kit, 1);
    expect(server.typed()).toBe('<C-l><clear-history>');
    expect(kit.attach.state().input).toEqual([]);
  });

  it('drops a clear requested offline', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    expect(() => kit.attach.clearPane()).not.toThrow();
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 1 }]);
    expect(kit.attach.heldInput('%0', 'send')).toBe(false);
    await settle();
    expect(server.typed()).toBe('');
  });

  it('keeps the text of a held message in its bubble, and Discard drops it', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('set-buffer');
    kit.attach.composer.edit('%0', 'deploy');
    await kit.attach.composer.send('%0');
    await settle();
    await reconnected(kit, 1);
    expect(kit.attach.state().input).toMatchObject([{ kind: 'held', message: true }]);
    expect(kit.attach.composer.draft('%0')).toMatchObject({ text: '', phase: { kind: 'idle' } });
    expect(kit.attach.composer.pending('%0')).toMatchObject([{ text: 'deploy' }]);
    // The input took the next message at once; the held one stays in its bubble.
    kit.attach.composer.edit('%0', 'other');
    expect(kit.attach.composer.draft('%0').text).toBe('other');

    expect(kit.attach.heldInput('%0', 'discard')).toBe(true);
    expect(kit.attach.composer.pending('%0')).toEqual([]);
    expect(kit.attach.composer.draft('%0')).toMatchObject({ text: 'other', phase: { kind: 'idle' } });
    hosts[0].release();
    await settle();
    expect(server.typed()).toBe('');
  });

  it('holds a Composer message whose line never reached tmux, and a late copy of it pastes nothing', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('set-buffer');
    kit.attach.composer.edit('%0', 'deploy');
    await kit.attach.composer.send('%0');
    await settle();
    await reconnected(kit, 1);
    expect(kit.attach.state().input).toMatchObject([{ kind: 'held', preview: 'deploy⏎' }]);

    kit.attach.heldInput('%0', 'send');
    await settle();
    expect(server.typed()).toBe('deploy<Enter>');

    hosts[0].release();
    await settle();
    expect(server.typed()).toBe('deploy<Enter>');
  });

  it('dismisses a loss notice and sends fresh keys', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, '\x03');
    kit.hosts[1].accept();
    await settle();
    kit.attach.discardedInput('%0', 'dismiss');
    type(kit, 'x');
    await settle();
    expect(server.typed()).toBe('x');
    expect(kit.attach.state().input).toEqual([]);
  });

  it('drops keys when the Pane runs another program than before the break', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, 'abc');
    server.runs('vim');
    kit.hosts[1].accept();
    await settle();
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 3 }]);
    expect(server.typed()).toBe('');
  });

  it('drops keys that waited longer than a reconnect takes', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, 'abc');
    // SSH answers while the new Client waits for the attach reply.
    hosts[1].transport.exec = async () => ({ stdout: '', stderr: '', exitCode: 0 });
    kit.clock.advance(8000);
    await settle();
    kit.clock.advance(23_000);
    kit.attach.reconnect();
    await settle();
    kit.hosts[kit.opened.length - 1].accept();
    await settle();
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 3 }]);
    expect(server.typed()).toBe('');
  });

  it('discards the keys with a notice when the server started again, and the new Pane gets nothing', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, 'abc');
    server.restart();
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().input).toEqual([
      { kind: 'lost', at: kit.clock.now(), paneId: '%0', count: 3, paste: false },
    ]);
    expect(server.typed()).toBe('');

    kit.attach.discardedInput('%0', 'dismiss');
    expect(kit.attach.state().input).toEqual([]);
    type(kit, 'x');
    await settle();
    expect(server.typed()).toBe('x');
  });

  it('does not type a late line with keys it called discarded when the Pane was started again', async () => {
    const { kit, server, hosts } = await typing();
    hosts[0].hold('if-shell');
    type(kit, 'abc');
    await settle();
    server.respawn();
    await reconnected(kit, 1);
    expect(kit.attach.state().input).toMatchObject([{ kind: 'lost', count: 3 }]);

    hosts[0].release();
    expect(server.typed()).toBe('');
  });

  it('never replays a scroll of a full-screen program', async () => {
    const server = fakeServer();
    const hosts = [fakeHost(server), fakeHost(server)];
    for (const host of hosts) host.answering('display-message', ['0\t0\t1\t0\t49\t41\t1\t1\t1']);
    const kit = attachOn({ hosts });
    await connected(kit);
    kit.attach.surfaceForPane('%0', fakeSurface(), GRID);
    await settle();

    hosts[0].hold('if-shell');
    kit.attach.view('%0').scroll(5, GRID);
    await settle();
    expect(hosts[0].verbs()).toContain('if-shell');
    await reconnected(kit, 1);
    expect(server.typed()).toBe('');
    expect(kit.attach.state().input).toEqual([]);
    expect(kit.said().join('\n')).toContain('outbox: %0 dropped 1 scroll or tap events');
  });

  it('keeps dropped input out of the Log and the notice', async () => {
    const { kit, hosts } = await typing();
    hosts[0].drop();
    await settle();
    type(kit, 'hunter2');
    kit.attach.view('%0').press('Enter');
    kit.hosts[1].accept();
    await settle();
    await kit.attach.close();

    const said = kit.said().join('\n');
    expect(said).not.toContain('holds 2 keys');
    expect(JSON.stringify(kit.attach.state().input)).not.toContain('hunter2');
    expect(said).not.toContain('hunter2');
    expect(said).not.toContain('68 75 6e');
  });
});

describe('a split or New Window across a break', () => {
  /** Two links to one tmux 3.8 server, so the second Connection sees what the first did. */
  async function onServer(version: 'guarded' | 'old' = 'guarded') {
    const server = version === 'guarded' ? fakeServer() : undefined;
    const sessions = fakeSessions(server?.pid);
    const kit = attachOn({ hosts: [fakeHost(server, sessions), fakeHost(server, sessions)] });
    await connected(kit);
    return { kit, sessions, server };
  }

  it('holds a Split tapped offline, checks the server, and sends it when the link comes back', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].drop();
    await settle();
    const fate = jest.fn();
    const watch = { signal: new AbortController().signal, show: jest.fn() };
    const made = kit.attach.split('down', fate, watch);
    await settle();
    expect(watch.show).toHaveBeenCalledWith('waiting');
    expect(sessions.ran).toEqual([]);
    kit.hosts[1].accept();
    await made;
    expect(watch.show).toHaveBeenLastCalledWith('sending');
    expect(fate).toHaveBeenCalledWith({ kind: 'made', paneId: '%2' });
    expect(sessions.ran).toEqual(['split-window -v -Z -t %0']);
  });

  it('drops a New Window 30 seconds from an offline tap and never sends it later', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].drop();
    await settle();
    const fate = jest.fn();
    const made = kit.attach.newWindow(fate);
    await settle();
    kit.clock.advance(29_999);
    expect(fate).not.toHaveBeenCalled();
    kit.clock.advance(1);
    await made;
    expect(fate).toHaveBeenCalledWith({ kind: 'dropped', reason: 'tmux did not run it within 30 s' });
    kit.hosts[1].accept();
    await settle();
    expect(sessions.ran).toEqual([]);
  });

  it('splits once when tmux answers', async () => {
    const { kit, sessions } = await onServer();

    await kit.attach.split('down');

    expect(sessions.ran).toEqual(['split-window -v -Z -t %0']);
  });

  it('ends without an error when the answer is lost, and does not split again after the reconnect', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].mute();

    const split = kit.attach.split('right');
    await settle();
    kit.hosts[0].drop();
    await expect(split).resolves.toBeUndefined();
    kit.hosts[1].accept();
    await settle();

    expect(sessions.ran).toEqual(['split-window -h -Z -t %0']);
    expect(kit.said()).toContain('verbs: Op 1 (split right in work) waits for the Connection to learn if tmux ran it');
    expect(kit.said()).toContain('verbs: Op 1 (split right in work) ran before the break');
  });

  it.each([
    ['a split', (attach: Attach) => attach.split('right')],
    ['a New Window', (attach: Attach) => attach.newWindow()],
  ])('ends %s that tmux ran without an error when the Connection breaks while the Window is read again', async (_what, run) => {
    const { kit } = await onServer();
    kit.hosts[0].hold('list-windows');

    const tapped = run(kit.attach);
    await settle();
    kit.hosts[0].drop();

    await expect(tapped).resolves.toBeUndefined();
    expect(kit.attach.state().trouble).toBeNull();
  });

  it('ends a split that tmux ran without an error, and shows the trouble, when tmux refuses the read after it', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].refuseCommand('list-windows');

    await expect(kit.attach.split('right')).resolves.toBeUndefined();

    expect(sessions.ran).toEqual(['split-window -h -Z -t %0']);
    expect(kit.attach.state().trouble?.text).toContain('the Host refused list-windows');
  });

  it('sends a New Window again when tmux never had it, and refuses the late copy', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].hold('if-shell');

    const added = kit.attach.newWindow();
    await settle();
    kit.hosts[0].drop();
    await expect(added).resolves.toBeUndefined();
    kit.hosts[1].accept();
    await settle();
    expect(sessions.ran).toEqual(['new-window -a -t work:']);

    // The line of the lost Connection reaches tmux after all.
    kit.hosts[0].release();
    await settle();

    expect(sessions.ran).toEqual(['new-window -a -t work:']);
    expect(kit.said()).toContain('verbs: Op 1 (New Window in work) did not run before the break; sending it again');
  });

  it('drops a kept split whose Session ended during the break', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].hold('if-shell');

    const split = kit.attach.split('right');
    await settle();
    kit.hosts[0].drop();
    await split;
    sessions.end('work');
    kit.hosts[1].accept();
    await settle();

    expect(sessions.ran).toEqual([]);
    expect(kit.said()).toContain('verbs: Op 1 (split right in work) dropped: the Session is gone');
  });

  it('drops a kept split when the tmux server started again during the break', async () => {
    const { kit, sessions, server } = await onServer();
    kit.hosts[0].hold('if-shell');

    const split = kit.attach.split('right');
    await settle();
    kit.hosts[0].drop();
    await split;
    server?.restart();
    sessions.restart();
    kit.hosts[1].accept();
    await settle();

    expect(sessions.ran).toEqual([]);
    expect(kit.said()).toContain('verbs: Op 1 (split right in work) dropped: the tmux server started again');
  });

  it('does not send again on a tmux older than 3.2, which cannot refuse a copy', async () => {
    const { kit, sessions } = await onServer('old');
    kit.hosts[0].hold('split-window');

    const split = kit.attach.split('right');
    await settle();
    kit.hosts[0].drop();
    await split;
    kit.hosts[1].accept();
    await settle();

    expect(sessions.ran).toEqual([]);
    expect(kit.said()).toContain(
      'verbs: Op 1 (split right in work) dropped: tmux is older than 3.2 and cannot refuse a copy, so it is not sent again',
    );
  });

  it('rejects with the words of tmux when it refuses the split', async () => {
    const { kit, sessions } = await onServer();
    sessions.refuse('no space for new pane');

    await expect(kit.attach.split('down')).rejects.toThrow('no space for new pane');
    sessions.refuse(null);
    await kit.attach.split('down');

    expect(sessions.ran).toEqual(['split-window -v -Z -t %0']);
  });

  it('cancels the unsent Split when the user closes its Placeholder', async () => {
    const { kit, sessions } = await onServer();
    kit.hosts[0].drop();
    await settle();

    const stop = new AbortController();
    const made = kit.attach.split('right', undefined, { signal: stop.signal, show: jest.fn() });
    stop.abort();
    await made;
    kit.hosts[1].accept();
    await settle();

    expect(sessions.ran).toEqual([]);
  });
});

describe('the Place', () => {
  /**
   * A Session with two Windows of two Panes each, `@0` (shell: %0 %1) and
   * `@1` (editor: %2 %3), whose active Window and Panes follow what the
   * Attach selects.
   */
  function twoWindows() {
    const host = fakeHost();
    let window = 0;
    const activePane = [0, 0];
    const panes = [['%0', '%1'], ['%2', '%3']];
    const names = ['shell', 'editor'];
    host.answering('select-window', (command) => {
      const target = /'[^']*:(\d+)'$/.exec(command);
      if (target) window = Number(target[1]);
      return [];
    });
    host.answering('select-pane', (command) => {
      const target = /'[^']*:(\d+)\.(\d+)'$/.exec(command);
      if (target) {
        window = Number(target[1]);
        activePane[window] = Number(target[2]);
      }
      return [];
    });
    host.answering('list-windows', () =>
      names.map((name, index) => `@${index}\t${index}\t${index === window ? 1 : 0}\t2\t1\t${name}\tzsh`));
    host.answering('list-panes', (command) => {
      if (command.includes("'-s'")) return panes.flat();
      const ids = panes[window];
      const layout = `b25d,49x41,0,0[49x20,0,0,${ids[0].slice(1)},49x20,0,21,${ids[1].slice(1)}]`;
      return ids.map((id, index) => `${index}\t${id}\tzsh\t${index === activePane[window] ? 1 : 0}\t/home/user\t${layout}`);
    });
    return host;
  }

  const place = (over: Partial<Place> = {}): Place => ({
    hostId: HOST.id,
    owner: { kind: 'topic', topicId: 'a' },
    session: 'work',
    window: { id: '@1', index: 1, name: 'editor' },
    pane: '%3',
    tab: null,
    at: '2026-11-15T10:00:00.000Z',
    ...over,
  });
  const sessionPlace = (session: string, over: Partial<Place> = {}): Place =>
    place({ owner: { kind: 'session', session }, session, ...over });
  const TAB = { url: 'http://100.64.0.1:3000/', page: 'http://100.64.0.1:3000/docs', scrollY: 420, window: '@1' };
  const where = (kit: ReturnType<typeof attachOn>) => {
    const { topology } = kit.attach.state();
    return `${topology.activeWindow?.id} ${topology.activePane?.id}`;
  };
  const written = (kit: ReturnType<typeof attachOn>) =>
    kit.places.map((each) => `${ownerOf(each)} ${each.session} ${each.window?.id} ${each.pane} ${each.tab?.page ?? 'no Tab'}`);

  const ownerOf = (each: Place) => (each.owner.kind === 'topic' ? each.owner.topicId : `Session ${each.owner.session}`);

  it('opens a Topic at the Window and Pane it was left at, and writes only where it ended', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a', restore: place() });
    await connected(kit);
    await settle();

    expect(where(kit)).toBe('@1 %3');
    expect(written(kit)).toEqual(['a work @1 %3 no Tab']);
  });

  it('waits for the user to accept the changed Host key before restoring the saved Window and Pane', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a', restore: place(), verdict: { kind: 'changed', stored: 'old' } });
    await connected(kit);
    expect(where(kit)).toBe('@0 %0');
    await expect(showWindow(kit.attach, '@1')).rejects.toThrow('Host key');
    expect(kit.hosts[0].commands.join('\n')).not.toContain("'select-window' '-t'");
    await kit.attach.acceptHostKey();
    await settle();
    expect(where(kit)).toBe('@1 %3');
  });

  it('finds the Window by index and name after Reopen gave it a new id, and keeps tmux’s Pane for one that is gone', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a',
      restore: place({ window: { id: '@41', index: 1, name: 'editor' }, pane: '%93' }) });
    await connected(kit);
    await settle();

    expect(where(kit)).toBe('@1 %2');
  });

  it('stays in tmux’s active Window when the Place’s Window is gone', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a',
      restore: place({ window: { id: '@41', index: 1, name: 'renamed' }, pane: '%3' }) });
    await connected(kit);
    await settle();

    expect(where(kit)).toBe('@0 %0');
    expect(written(kit)).toEqual(['a work @0 %0 no Tab']);
  });

  it('keeps the Tab that was on top in the Place until the Web View that shows it leaves', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a', restore: place({ tab: TAB }) });
    await connected(kit);
    await settle();

    expect(written(kit)).toEqual(['a work @1 %3 http://100.64.0.1:3000/docs']);
    const token = kit.attach.showTab(TAB);
    kit.attach.leaveTab(token);
    await settle();
    expect(written(kit).at(-1)).toBe('a work @1 %3 no Tab');
  });

  it('writes the Place as the user moves, and the Tab the Web View shows', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a' });
    await connected(kit);
    await settle();
    await kit.attach.selectWindow('@1');
    await settle();
    const token = kit.attach.showTab({ url: TAB.url, page: TAB.url, scrollY: 0, window: TAB.window });
    kit.attach.updateTab(token, { page: TAB.page, scrollY: 420 });
    await settle();

    expect(written(kit)).toEqual([
      'a work @0 %0 no Tab',
      'a work @1 %2 no Tab',
      'a work @1 %2 http://100.64.0.1:3000/',
      'a work @1 %2 http://100.64.0.1:3000/docs',
    ]);
    expect(kit.places.at(-1)?.tab).toEqual(TAB);
  });

  it('keeps the Tab of the Topic the user left when the Web View goes after the switch', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a' });
    await connected(kit);
    await settle();
    const token = kit.attach.showTab(TAB);
    await settle();

    await kit.attach.switchSession({ sessionName: 'play', topic: { id: 'b' as TopicId, seed: null } });
    kit.attach.leaveTab(token);
    await settle();

    const lastFor = (owner: string) => kit.places.filter((each) => ownerOf(each) === owner).at(-1);
    expect(lastFor('a')?.tab).toEqual(TAB);
    expect(kit.places.filter((each) => ownerOf(each) === 'b').map((each) => each.tab)).toEqual([null]);
  });

  it('ignores a stale token once another Tab is shown', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'a' });
    await connected(kit);
    await settle();
    const first = kit.attach.showTab(TAB);
    kit.attach.showTab({ ...TAB, url: 'https://github.com/', page: 'https://github.com/' });
    kit.attach.leaveTab(first);
    kit.attach.updateTab(first, { page: 'http://elsewhere.ts.net/', scrollY: 1 });
    await settle();

    expect(kit.places.at(-1)?.tab?.page).toBe('https://github.com/');
  });

  it('goes back to the Place when the Topic is opened again after its Session ended', async () => {
    const { kit, holder } = heldOn({ hosts: [twoWindows(), twoWindows()], topicId: 'a' });
    await holder.open(opening({ topicId: 'a' }));
    await connected(kit);
    kit.hosts[0].exit('');
    await settle();

    await holder.open(opening({ topicId: 'a', restore: place() }));
    await settle();
    kit.hosts[1].accept();
    await settle();

    expect(kit.attach.state().phase.kind).toBe('connected');
    expect(where(kit)).toBe('@1 %3');
  });

  it('goes back to the Place of the Topic it holds, its Tab included, and of a Topic opened from another one', async () => {
    const kit = attachOn({ hosts: [twoWindows()], topicId: 'b', sessionName: 'play' });
    await connected(kit);
    await settle();

    // Back from the Web View kept the Tab, and the Host Screen opens the same Topic.
    await kit.attach.switchSession({ sessionName: 'play', topic: { id: 'b' as TopicId, seed: null },
      restore: place({ owner: { kind: 'topic', topicId: 'b' }, session: 'play', tab: TAB }) });
    await settle();
    expect(where(kit)).toBe('@1 %3');
    expect(written(kit).at(-1)).toContain(TAB.page);

    await kit.attach.switchSession({ sessionName: 'work', topic: { id: 'a' as TopicId, seed: null }, restore: place() });
    await settle();
    expect(where(kit)).toBe('@1 %3');
    expect(kit.attach.state().topic?.id).toBe('a');
  });

  it('writes a Session Place for an Attach with no Topic as the user moves, and the Tab the Web View shows', async () => {
    const kit = attachOn({ hosts: [twoWindows()] });
    await connected(kit);
    await settle();
    await kit.attach.selectWindow('@1');
    await settle();
    const token = kit.attach.showTab({ url: TAB.url, page: TAB.url, scrollY: 0, window: TAB.window });
    kit.attach.updateTab(token, { page: TAB.page, scrollY: 420 });
    await settle();

    expect(written(kit)).toEqual([
      'Session work work @0 %0 no Tab',
      'Session work work @1 %2 no Tab',
      'Session work work @1 %2 http://100.64.0.1:3000/',
      'Session work work @1 %2 http://100.64.0.1:3000/docs',
    ]);
  });

  it('opens a Session with no Topic at its Session Place, with its Tab in the Place', async () => {
    const kit = attachOn({ hosts: [twoWindows()], restore: sessionPlace('work', { tab: TAB }) });
    await connected(kit);
    await settle();

    expect(where(kit)).toBe('@1 %3');
    expect(written(kit)).toEqual(['Session work work @1 %3 http://100.64.0.1:3000/docs']);
  });

  it('ignores a Place whose owner is not what the Attach holds', async () => {
    const inTopic = attachOn({ hosts: [twoWindows()], topicId: 'a', restore: sessionPlace('work', { tab: TAB }) });
    const noTopic = attachOn({ hosts: [twoWindows()], restore: place({ tab: TAB }) });
    for (const kit of [inTopic, noTopic]) {
      await connected(kit);
      await settle();
      expect(where(kit)).toBe('@0 %0');
    }

    await noTopic.attach.switchSession({ sessionName: 'play', topic: null, restore: sessionPlace('work') });
    await settle();
    expect(where(noTopic)).toBe('@0 %0');
    expect(written(noTopic).at(-1)).toBe('Session play play @0 %0 no Tab');
  });

  it('opens at a Place with a Tab, of a Topic or a Session, when no Surface has mounted', async () => {
    // The Web View stands in the Terminal Screen's place, so nothing reports a grid.
    for (const kit of [
      attachOn({ hosts: [twoWindows()], topicId: 'a', restore: place({ tab: TAB }) }),
      attachOn({ hosts: [twoWindows()], restore: sessionPlace('work', { tab: TAB }) }),
    ]) {
      await settle();
      kit.hosts[0].accept();
      await settle();

      expect(kit.attach.state().phase.kind).toBe('connected');
      expect(where(kit)).toBe('@1 %3');
      expect(written(kit).at(-1)).toContain(TAB.page);
      expect(kit.hosts[0].verbs()).not.toContain('refresh-client');
    }
  });

  it('moves nothing for a pick of the Session it holds that has no Place of what it holds', async () => {
    // In a Topic: the Topic stays, and the Session Place is not its Place.
    const inTopic = attachOn({ hosts: [twoWindows()], topicId: 'a' });
    // With no Topic: a Place of another owner is no Place of this Session.
    const noTopic = attachOn({ hosts: [twoWindows()] });
    const asked = [
      { kit: inTopic, restore: sessionPlace('work', { tab: TAB }) },
      { kit: noTopic, restore: place({ tab: TAB }) },
    ];
    for (const { kit, restore } of asked) {
      await connected(kit);
      await settle();
      const stamps = kit.wrote.length;

      await kit.attach.switchSession({ sessionName: 'work', topic: null, restore });
      await settle();

      expect(where(kit)).toBe('@0 %0');
      expect(kit.wrote.slice(stamps)).toEqual([]);
    }
    expect(inTopic.attach.state().topic?.id).toBe('a');
  });

  it('goes back to the Session Place of the Session it holds, its Tab included', async () => {
    const kit = attachOn({ hosts: [twoWindows()] });
    await connected(kit);
    await settle();

    // Back from the Web View kept the Tab, and the Sessions tab opens the same Session.
    await kit.attach.switchSession({ sessionName: 'work', topic: null, restore: sessionPlace('work', { tab: TAB }) });
    await settle();
    expect(where(kit)).toBe('@1 %3');
    expect(written(kit).at(-1)).toContain(TAB.page);
  });

  it('keeps the Tab of the Session the user left when the Web View goes after the switch', async () => {
    const kit = attachOn({ hosts: [twoWindows()] });
    await connected(kit);
    await settle();
    const token = kit.attach.showTab(TAB);
    await settle();

    await kit.attach.switchSession({ sessionName: 'play', topic: null });
    kit.attach.leaveTab(token);
    await settle();

    const lastFor = (owner: string) => kit.places.filter((each) => ownerOf(each) === owner).at(-1);
    expect(lastFor('Session work')?.tab).toEqual(TAB);
    expect(kit.places.filter((each) => ownerOf(each) === 'Session play').map((each) => each.tab)).toEqual([null]);
  });
});

describe('a Session moved into a Topic', () => {
  it('holds the Topic when the Host moved the Session it is on, and keeps the name the Host gives it', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].notify('%session-changed $1 work');
    await settle();
    const commands = kit.hosts[0].commands.length;

    kit.attach.movedIntoTopic('$2' as SessionId, 'other', 'dock' as TopicId);
    expect(kit.attach.state().topic).toBeNull();
    kit.hosts[0].notify('%session-renamed $1 work/ship');
    await settle();
    kit.attach.movedIntoTopic('$1' as SessionId, 'work', 'ship' as TopicId);
    await settle();

    expect(kit.attach.state().topic?.id).toBe('ship');
    expect(kit.attach.state().sessionName).toBe('work/ship');
    expect(kit.wrote.at(-1)).toBe('last place host-1 work/ship ship');
    expect(kit.hosts[0].commands.slice(commands).some((line) => line.startsWith("'switch-client'"))).toBe(false);
  });

  it('records where it arrived under the new name when the Host answers before tmux says it renamed the Session', async () => {
    const kit = attachOn();
    await connected(kit);
    kit.hosts[0].notify('%session-changed $1 work');
    await settle();
    const before = kit.wrote.length;

    kit.attach.movedIntoTopic('$1' as SessionId, 'work', 'ship' as TopicId);
    await settle();
    expect(kit.attach.state().topic?.id).toBe('ship');
    kit.hosts[0].notify('%session-renamed $1 work/ship');
    await settle();

    expect(kit.wrote.slice(before)).toEqual(['session host-1 work/ship', 'last place host-1 work/ship ship']);
  });

  it('holds the Topic of a Session moved while it was not connected, known by its name', async () => {
    const kit = attachOn();
    kit.attach.movedIntoTopic('$1' as SessionId, 'work', 'ship' as TopicId);
    expect(kit.attach.state().topic?.id).toBe('ship');
  });
});

describe('Unread on visit', () => {
  const topic = (id: string): TopicDetail => ({ id: id as TopicId, label: id, note: null,
    state: 'live', sessions: [], agentPanes: [] });
  const destination = (sessionName: string, id: string) => ({ sessionName, topic: { id: id as TopicId, seed: topic(id) } });
  const TWO = 'b25d,49x41,0,0[49x20,0,0,0,49x20,0,21,2]';
  function visits() {
    const marked: string[] = [];
    return { marked, markPanesRead: (hostId: string, panes: readonly string[]) => { marked.push(`${hostId} ${panes.join(' ')}`); return true; } };
  }
  /** A Window of two Panes, %0 active, zoomed or not. */
  function splitHost(zoomed: boolean) {
    const split = fakeHost();
    split.answering('list-windows', [`@0\t0\t1\t2\t${zoomed ? 1 : 0}\tshell\tzsh`]);
    split.answering('list-panes', [`0\t%0\tzsh\t1\t/home/user\t${TWO}`, `1\t%2\tzsh\t0\t/home/user\t${TWO}`]);
    return split;
  }

  it('reads the shown Panes each time the Terminal Screen comes into focus', async () => {
    const { marked, markPanesRead } = visits();
    const kit = attachOn({ topicId: 'a', markPanesRead });
    await connected(kit);
    expect(marked).toEqual([]);

    const blur = kit.attach.terminalFocused();
    expect(marked).toEqual(['host-1 %0']);
    blur();
    kit.attach.terminalFocused();
    expect(marked).toEqual(['host-1 %0', 'host-1 %0']);
  });

  it('waits for the Session to attach when the Terminal Screen comes into focus first', async () => {
    const { marked, markPanesRead } = visits();
    const kit = attachOn({ topicId: 'a', markPanesRead });
    kit.attach.terminalFocused();
    expect(marked).toEqual([]);

    await connected(kit);
    expect(marked).toEqual(['host-1 %0']);
  });

  it('reads every Pane of an unzoomed Window, and only the active one of a zoomed Window', async () => {
    const plain = visits();
    const unzoomed = attachOn({ hosts: [splitHost(false)], zoomed: false, markPanesRead: plain.markPanesRead });
    await connected(unzoomed);
    unzoomed.attach.terminalFocused();
    expect(plain.marked).toEqual(['host-1 %0 %2']);

    const zoomedVisits = visits();
    const zoomed = attachOn({ hosts: [splitHost(true)], markPanesRead: zoomedVisits.markPanesRead });
    await connected(zoomed);
    zoomed.attach.terminalFocused();
    expect(zoomedVisits.marked).toEqual(['host-1 %0']);
  });

  it('reads only the active Pane while the Chat View shows it, and the others when the Terminal View is back', async () => {
    const { marked, markPanesRead } = visits();
    const kit = attachOn({ hosts: [splitHost(false)], zoomed: false, markPanesRead });
    await connected(kit);
    kit.attach.chatViewShown(true);
    kit.attach.terminalFocused();
    expect(marked).toEqual(['host-1 %0']);

    kit.attach.chatViewShown(false);
    expect(marked).toEqual(['host-1 %0', 'host-1 %2']);
  });

  it('reads only the Pane that newly shows when the Window is unzoomed, each time, as the Mac does', async () => {
    const { marked, markPanesRead } = visits();
    const split = splitHost(true);
    const kit = attachOn({ hosts: [split], markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused();

    const zoom = async (zoomed: boolean) => {
      split.answering('list-windows', [`@0\t0\t1\t2\t${zoomed ? 1 : 0}\tshell\tzsh`]);
      split.notify(`%layout-change @0 ${TWO} ${TWO} *${zoomed ? 'Z' : ''}`);
      await settle();
    };
    await zoom(false);
    expect(marked).toEqual(['host-1 %0', 'host-1 %2']);
    await zoom(true);
    await zoom(false);
    expect(marked).toEqual(['host-1 %0', 'host-1 %2', 'host-1 %2']);
  });

  it('reads only the Pane a laptop `select-pane` makes active in a Window the Zoom preference keeps zoomed', async () => {
    const { marked, markPanesRead } = visits();
    const THREE = 'b25d,49x41,0,0[49x13,0,0,0,49x13,0,14,2,49x13,0,28,4]';
    const host = fakeHost();
    const window = (zoomed: boolean) => [`@0\t0\t1\t3\t${zoomed ? 1 : 0}\tshell\tzsh`];
    const panes = (active: string) => ['%0', '%2', '%4'].map((id, at) =>
      `${at}\t${id}\tzsh\t${id === active ? 1 : 0}\t/home/user\t${THREE}`);
    host.answering('list-windows', window(true));
    host.answering('list-panes', panes('%0'));
    const kit = attachOn({ hosts: [host], markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused();
    expect(marked).toEqual(['host-1 %0']);

    // tmux drops the zoom, then names the new active Pane, and answers the
    // phone's reads only after both.
    const rezoomed = () => host.commands.some((line) => line.startsWith("'resize-pane'"));
    host.answering('list-windows', () => window(rezoomed()));
    host.answering('list-panes', panes('%2'));
    host.hold('list-windows');
    host.notify(`%layout-change @0 ${THREE} ${THREE} *`);
    host.notify('%window-pane-changed @0 %2');
    host.release();
    await settle();

    expect(rezoomed()).toBe(true);
    expect(kit.attach.state().topology.activeWindow?.zoomed).toBe(true);
    expect(marked).toEqual(['host-1 %0', 'host-1 %2']);
  });

  it('reads the Panes of a Window unzoomed at the laptop although the Zoom preference is on', async () => {
    const { marked, markPanesRead } = visits();
    const split = splitHost(true);
    const kit = attachOn({ hosts: [split], markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused();

    split.answering('list-windows', ['@0\t0\t1\t2\t0\tshell\tzsh']);
    split.notify(`%layout-change @0 ${TWO} ${TWO} *`);
    await settle();

    expect(split.commands.some((line) => line.startsWith("'resize-pane'"))).toBe(false);
    expect(marked).toEqual(['host-1 %0', 'host-1 %2']);
  });

  it('reads the shown Panes of each Window picked, also one shown before', async () => {
    const { marked, markPanesRead } = visits();
    const host = fakeHost();
    const kit = attachOn({ hosts: [host], markPanesRead });
    listOtherWindow(kit.hosts[0], 3);
    await connected(kit);
    kit.attach.terminalFocused();
    const windows = (active: 0 | 3) => [`@0\t0\t${active === 0 ? 1 : 0}\t1\t0\tshell\tzsh`, `@3\t3\t${active === 3 ? 1 : 0}\t1\t0\tlogs\tzsh`];
    host.answering('list-windows', windows(3));
    host.answering('list-panes', ['0\t%9\tzsh\t1\t/home/user\tb25d,49x41,0,0,9']);
    await kit.attach.selectWindow('@3');
    await settle();
    host.answering('list-windows', windows(0));
    host.answering('list-panes', ['0\t%0\tzsh\t1\t/home/user\tb25d,49x41,0,0,0']);
    await kit.attach.selectWindow('@0');
    await settle();

    expect(marked).toEqual(['host-1 %0', 'host-1 %9', 'host-1 %0']);
  });

  it('reads only the active Pane of a split Window that the Zoom preference zooms as the user picks it', async () => {
    const { marked, markPanesRead } = visits();
    const host = fakeHost();
    const kit = attachOn({ hosts: [host], markPanesRead });
    listOtherWindow(kit.hosts[0], 3);
    await connected(kit);
    kit.attach.terminalFocused();
    const LOGS = 'b25d,49x41,0,0[49x20,0,0,5,49x20,0,21,6]';
    const windows = (zoomed: boolean) => ['@0\t0\t0\t1\t0\tshell\tzsh', `@3\t3\t1\t2\t${zoomed ? 1 : 0}\tlogs\tzsh`];
    host.answering('list-windows', windows(false));
    host.answering('list-panes', [`0\t%5\tzsh\t1\t/home/user\t${LOGS}`, `1\t%6\tzsh\t0\t/home/user\t${LOGS}`]);
    host.hold('resize-pane');

    const picked = kit.attach.selectWindow('@3');
    host.notify('%session-window-changed $1 @3');
    await settle();
    expect(kit.attach.state().topology.panes.map((pane) => pane.id)).toEqual(['%5', '%6']);
    expect(marked).toEqual(['host-1 %0']);

    host.answering('list-windows', windows(true));
    host.release();
    await picked;
    await settle();
    expect(marked).toEqual(['host-1 %0', 'host-1 %5']);
  });

  it('sends the shown Panes at the next look when there was no Host Server to send them to', async () => {
    const marked: string[] = [];
    let server = false;
    const kit = attachOn({ markPanesRead: (_hostId, panes) => {
      if (server) marked.push(panes.join(' '));
      return server;
    } });
    await connected(kit);
    kit.attach.terminalFocused();
    expect(marked).toEqual([]);

    server = true;
    kit.hosts[0].notify('%session-renamed $1 renamed');
    await settle();
    expect(marked).toEqual(['%0']);
  });

  it('sends the shown Panes when the Host Server starts, if there was none to send them to', async () => {
    const marked: string[] = [];
    let server = false;
    const heard = new Set<() => void>();
    const kit = attachOn({
      markPanesRead: (_hostId, panes) => {
        if (server) marked.push(panes.join(' '));
        return server;
      },
      onHostServerChange: (hostId, changed) => {
        expect(hostId).toBe('host-1');
        heard.add(changed);
        return () => heard.delete(changed);
      },
    });
    await connected(kit);
    kit.attach.terminalFocused();
    expect(marked).toEqual([]);

    server = true;
    for (const changed of heard) changed();
    expect(marked).toEqual(['%0']);

    await kit.attach.close();
    expect(heard.size).toBe(0);
  });

  it('reads nothing while the Terminal Screen is out of focus', async () => {
    const { marked, markPanesRead } = visits();
    const split = splitHost(true);
    const kit = attachOn({ hosts: [split], topicId: 'a', markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused()();

    split.answering('list-windows', ['@0\t0\t1\t2\t0\tshell\tzsh']);
    split.notify(`%layout-change @0 ${TWO} ${TWO} *`);
    await kit.attach.switchSession(destination('play', 'b'));
    await settle();

    expect(marked).toEqual(['host-1 %0']);
  });

  it('reads the shown Panes again when the Attach switches Session, in a Topic or in none', async () => {
    const { marked, markPanesRead } = visits();
    const kit = attachOn({ topicId: 'a', markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused();

    await kit.attach.switchSession(destination('play', 'b'));
    await settle();
    await kit.attach.switchSession({ sessionName: 'work', topic: null });
    await settle();

    expect(marked).toEqual(['host-1 %0', 'host-1 %0', 'host-1 %0']);
  });

  it('reads nothing more after a plain same-Session pick or a rename', async () => {
    const { marked, markPanesRead } = visits();
    const kit = attachOn({ topicId: 'a', markPanesRead });
    await connected(kit);
    kit.attach.terminalFocused();
    await kit.attach.switchSession(destination('work', 'a'));
    kit.hosts[0].notify('%session-renamed $1 renamed');
    await settle();
    expect(marked).toEqual(['host-1 %0']);
  });
});

it('records Session visits on arrival, opening the held Session, and switching Session', async () => {
  const visited: string[] = [];
  const kit = attachOn({ recordSessionVisit: (_host, session) => visited.push(session) });
  await connected(kit);
  await kit.attach.switchSession({ sessionName: 'work', topic: null });
  await kit.attach.switchSession({ sessionName: 'play', topic: null });
  expect(visited).toEqual(['work', 'work', 'play']);
  await kit.attach.close();
});

it('scrolls and copies the original Pane locally after a changed Host key', async () => {
  const server = fakeServer();
  const hosts = [fakeHost(server), fakeHost(server)];
  hosts[0].answering('capture-pane', (command) => command.includes("'-S'") ? ['prior', 'kept'] : ['kept', 'latest']);
  const options: Parameters<typeof attachOn>[0] = { hosts };
  const kit = attachOn(options);
  await connected(kit);
  hosts[0].notify('%session-changed $1 work');
  await settle();
  const surface = fakeSurface();
  const copy = jest.spyOn(surface, 'showSelection');
  const grid = { rows: 2, cols: 49 };
  kit.attach.surfaceForPane('%0', surface, grid);
  await settle();
  const view = kit.attach.view('%0');
  view.scroll(1, grid);
  await settle();
  options.verdict = { kind: 'changed', stored: 'old' };
  hosts[0].drop();
  await settle();
  hosts[1].accept();
  hosts[1].notify('%session-changed $1 work');
  await settle();
  const before = hosts[1].commands.length;
  expect(kit.attach.state().keyChanged).toBe(true);
  expect(kit.attach.view('%0')).toBe(view);
  view.scroll(-1, grid);
  view.beginSelection({ x: 1, y: 1 });
  expect(copy).toHaveBeenLastCalledWith(expect.objectContaining({
    rows: [expect.objectContaining({ text: 'kept' }), expect.objectContaining({ text: 'latest' })],
  }), { x: 1, y: 1 });
  expect(hosts[1].commands).toHaveLength(before);
});
