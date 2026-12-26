// e2e: seam:conversation
// e2e proves: `src/chat/conversation.ts` `src/chat/conversation-store.ts` `src/ssh/conversation-feed.ts` `src/ssh/host-server.ts` `src/ssh/host-server-channel.ts`
/**
 * The conversation feed, against a real `muxify server`.
 *
 * Not part of `pnpm test`, which is hermetic:
 *
 *   pnpm e2e:conversation-feed
 *
 * It uses the Host CLI in `../muxify-shell/build/host-cli`, as the other Host
 * CLI suites do, or in MUXIFY_HOST_CLI_DIR, and the Transcript fixtures of the
 * same desktop repo. MUXIFY_HOST_CLI names one binary instead, and
 * MUXIFY_FIXTURES a fixtures folder.
 * `MUXIFY_HOST_CLI_NO_CONVERSATION` names a Host CLI without it, for the "no
 * feed" check, which is skipped when it is unset. The Host CLI runs as the
 * link would run it over SSH: one exec channel, here a child shell.
 *
 * One tmux Pane runs `sleep` linked as `claude`. Its `@muxify_agent*` options
 * name a copy of a Claude Transcript from MuxifyCore's fixtures, which the
 * suite appends to and swaps. Every command runs against a Muxify and a tmux
 * server of its own: its folder is under /tmp, and the suite stops only a
 * server whose socket lies inside it.
 */
import { execFile, spawn, type ChildProcess } from 'child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { performance } from 'perf_hooks';

import { parseConversationItem } from '@/chat/conversation';
import { emptyConversation, reduceConversation, type ConversationState } from '@/chat/conversation-store';
import { followConversation, type ConversationFeedState } from '@/ssh/conversation-feed';
import { createHostServer, type HostServer, type HostServerState, type OpenServerChannel } from '@/ssh/host-server';
import type { LifecyclePhase } from '@/tmux/attach';
import { shellQuote } from '@/tmux/commands';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => { throw new Error('this suite gives its own Connections'); } }));

const HOST_CLI_DIR = process.env.MUXIFY_HOST_CLI_DIR ?? resolve(__dirname, '..', '..', 'muxify-shell', 'build', 'host-cli');
const MUXIFY = process.env.MUXIFY_HOST_CLI ?? join(HOST_CLI_DIR, `muxify-darwin-${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`);
const MUXIFY_WITHOUT = process.env.MUXIFY_HOST_CLI_NO_CONVERSATION;
const FIXTURES = resolve(
  process.env.MUXIFY_FIXTURES ?? join(HOST_CLI_DIR, '..', '..', 'Packages', 'MuxifyCore', 'Tests', 'MuxifyCoreTests', 'Fixtures'),
);

/** The two Transcripts and the conversation ids their lines carry. */
const FIRST = { file: 'claude-2.1.296.jsonl', id: '3f7cbb06-87e1-4cb6-95af-19b5e4b63062' };
const SECOND = { file: 'claude-2.1.332.jsonl', id: '6556aa6c-7edd-4a18-9ec2-72926dd97a52' };
/** The server's first batch: the last N Entries. */
const FIRST_BATCH = 200;

// /tmp, not os.tmpdir(): a tmux socket path must stay under 104 bytes.
const root = realpathSync(mkdtempSync('/tmp/muxify-e2e-conversation.'));
const { TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
const env = {
  ...inherited,
  MUXIFY_CONFIG: join(root, 'config.yaml'),
  XDG_STATE_HOME: join(root, 'state'),
  TMUX_TMPDIR: root,
};

function runInShell(command: string): Promise<{ stdout: string; exitCode: number }> {
  return new Promise((done, fail) => {
    execFile('/bin/sh', ['-c', command], { env, maxBuffer: 64 << 20 }, (error, stdout) => {
      if (error && typeof error.code !== 'number') return fail(error);
      done({ stdout, exitCode: typeof error?.code === 'number' ? error.code : 0 });
    });
  });
}

const children: ChildProcess[] = [];
/** Feeds and servers a test opened. A failed test never reaches its own stop, and an open server keeps Jest alive. */
const opened: (() => void)[] = [];
/** The bytes that the channels have printed so far: the frames, as the Host sent them. */
let channelBytes = 0;

/**
 * The speed of the phone's link, in bits per second, for the channels' Host output. Null: as fast as the pipe. The
 * first-open check sets it, so the time it measures includes what a mobile link costs, not only the Host's work.
 */
let linkBitsPerSecond: number | null = null;
let linkFreeAt = 0;
/** Settles when each chunk sent so far has arrived. Chunks arrive in the order sent, also when the speed changes. */
let link: Promise<void> = Promise.resolve();
function overTheLink(chunk: Buffer, deliver: () => void) {
  const cost = linkBitsPerSecond === null ? 0 : (chunk.byteLength * 8 * 1000) / linkBitsPerSecond;
  linkFreeAt = Math.max(linkFreeAt, performance.now()) + cost;
  const arrives = linkFreeAt;
  link = link.then(async () => {
    const left = arrives - performance.now();
    if (left > 0) await new Promise((done) => setTimeout(done, left));
    deliver();
  });
}

const openChannel: OpenServerChannel = (command, events) => {
  const child = spawn('/bin/sh', ['-c', command], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  const bytes = (chunk: Buffer) => chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer;
  child.stdout.on('data', (chunk: Buffer) => {
    channelBytes += chunk.byteLength;
    overTheLink(chunk, () => events.onData(bytes(chunk)));
  });
  child.stderr.on('data', (chunk: Buffer) => events.onStderr(bytes(chunk)));
  child.on('close', (code) => void link.then(() => events.onClosed(code ?? undefined)));
  child.stdin.on('error', () => {});
  return Promise.resolve({
    write: (chunk) => {
      child.stdin.write(chunk);
    },
    close: async () => {
      child.stdin.end();
      child.kill();
    },
  });
};

function startServer(cli: string): HostServer {
  const server = createHostServer({
    open: openChannel,
    locate: () => Promise.resolve(cli),
    forget: () => {},
    version: async (path) => (await runInShell(`${shellQuote(path)} --version`)).stdout.trim(),
    connected: () => true,
    build: 'Muxify e2e build 1',
  });
  opened.push(() => server.close());
  return server;
}

function until(server: HostServer, kinds: HostServerState['kind'][]): Promise<HostServerState> {
  return new Promise((done) => {
    if (kinds.includes(server.state().kind)) return done(server.state());
    const stop = server.onState((state) => {
      if (!kinds.includes(state.kind)) return;
      stop();
      done(state);
    });
  });
}

function eventually<T>(read: () => T | undefined, what: string, ms = 8000): Promise<T> {
  const start = performance.now();
  return new Promise((done, fail) => {
    const tick = () => {
      const value = read();
      if (value !== undefined) return done(value);
      if (performance.now() - start > ms) return fail(new Error(`${what}: not within ${ms} ms`));
      setTimeout(tick, 20);
    };
    tick();
  });
}

/** A live feed, with what it was asked and what the Host sent. */
function feedOf(server: HostServer, pane: string) {
  const subscribed: Record<string, unknown>[] = [];
  const frames: { at: number; bytes: number; item: unknown }[] = [];
  const phases = new Set<(phase: LifecyclePhase) => void>();
  const spy: HostServer = {
    ...server,
    subscribe: (payload, onItem) => {
      subscribed.push((payload as { conversation: Record<string, unknown> }).conversation);
      return server.subscribe(payload, (item) => {
        frames.push({ at: performance.now(), bytes: Buffer.byteLength(JSON.stringify(item)), item });
        onItem(item);
      });
    },
  };
  let state: ConversationFeedState | null = null;
  const { stop } = followConversation(
    spy,
    { target: { pane }, watch: false, lifecycle: (listener) => { phases.add(listener); return () => phases.delete(listener); } },
    (next) => { state = next; },
  );
  opened.push(stop);
  return {
    subscribed,
    frames,
    stop,
    phase: (phase: LifecyclePhase) => phases.forEach((listener) => listener(phase)),
    state: () => state,
    held: (): ConversationState | undefined => (state?.kind === 'following' ? state.conversation : undefined),
  };
}

/** The Host finds a recorded Transcript only when its file name ends with the conversation id. */
const BIG_ID = 'ffffffff-0000-4000-8000-000000000001';
const transcript = join(root, `${FIRST.id}.jsonl`);
const secondTranscript = join(root, `${SECOND.id}.jsonl`);
const bigTranscript = join(root, `${BIG_ID}.jsonl`);
let pane = '';
let bigPane = '';

const tmux = (args: string) => runInShell(`tmux ${args}`);

async function point(target: string, at: { file: string; id: string }): Promise<void> {
  await tmux(`set-option -p -t ${target} @muxify_agent_conversation ${at.id}`);
  await tmux(`set-option -p -t ${target} @muxify_agent_transcript ${shellQuote(at.file)}`);
}

/** The Entries `muxify agent conversation` prints for the Pane. */
async function printedEntries(target: string): Promise<{ index: number; role: string }[]> {
  const out = (await runInShell(`${shellQuote(MUXIFY)} agent conversation ${target} --role all --full --json`)).stdout;
  return out.split('\n').filter(Boolean).slice(1).map((line) => JSON.parse(line) as { index: number; role: string });
}

/** One more user line and one more assistant line, in the shape of Claude Code 2.1.296. */
function appendTurn(file: string, session: string, text: string): void {
  const at = new Date().toISOString();
  const base = { isSidechain: false, userType: 'external', cwd: '/work', sessionId: session, version: '2.1.296', timestamp: at };
  appendFileSync(file, `${JSON.stringify({ ...base, parentUuid: null, type: 'user', uuid: `u-${text}`, message: { role: 'user', content: text } })}\n`);
  appendFileSync(file, `${JSON.stringify({
    ...base, parentUuid: `u-${text}`, type: 'assistant', uuid: `a-${text}`,
    message: { id: `msg_${text}`, type: 'message', role: 'assistant', content: [{ type: 'text', text: `${text} answered` }] },
  })}\n`);
}

/** A Transcript of about 11 MB: user and assistant lines of 8000 characters each, which the Host clips at 4 KiB. */
function writeBigTranscript(file: string, session: string): void {
  const long = 'x'.repeat(8000);
  const lines: string[] = [];
  let bytes = 0;
  for (let i = 0; bytes < 11 * 1024 * 1024; i++) {
    const base = { isSidechain: false, userType: 'external', cwd: '/work', sessionId: session, version: '2.1.296', timestamp: new Date(1_760_000_000_000 + i * 1000).toISOString() };
    const line = JSON.stringify(
      i % 2 === 0
        ? { ...base, parentUuid: i === 0 ? null : `l-${i - 1}`, type: 'user', uuid: `l-${i}`, message: { role: 'user', content: `${i} ${long}` } }
        : { ...base, parentUuid: `l-${i - 1}`, type: 'assistant', uuid: `l-${i}`, message: { id: `msg_${i}`, type: 'message', role: 'assistant', content: [{ type: 'text', text: `${i} ${long}` }] } },
    );
    lines.push(line);
    bytes += line.length + 1;
  }
  writeFileSync(file, `${lines.join('\n')}\n`);
}

beforeAll(async () => {
  if (!existsSync(MUXIFY)) throw new Error(`no Host CLI at ${MUXIFY}: set MUXIFY_HOST_CLI_DIR`);
  mkdirSync(join(root, 'bin'));
  // An Agent Pane runs a process that is named `claude`.
  symlinkSync(realpathSync('/bin/sleep'), join(root, 'bin', 'claude'));
  copyFileSync(join(FIXTURES, FIRST.file), transcript);
  copyFileSync(join(FIXTURES, SECOND.file), secondTranscript);
  writeBigTranscript(bigTranscript, BIG_ID);
  await runInShell(`: > ${shellQuote(env.MUXIFY_CONFIG)}`);
  await tmux('-f /dev/null new-session -d -s 0');
  const socket = (await tmux("display -p '#{socket_path}'")).stdout.trim();
  if (!socket.startsWith(`${root}/`)) throw new Error(`the tmux server is outside the run folder: ${socket}`);
  const claude = join(root, 'bin', 'claude');
  await tmux(`new-session -d -s agent "exec ${claude} 3600"`);
  await tmux(`new-session -d -s big "exec ${claude} 3600"`);
  pane = (await tmux("display -p -t agent '#{pane_id}'")).stdout.trim();
  bigPane = (await tmux("display -p -t big '#{pane_id}'")).stdout.trim();
  for (const [target, at] of [[pane, transcript], [bigPane, bigTranscript]] as const) {
    await tmux(`set-option -p -t ${target} @muxify_agent claude`);
    await point(target, { file: at, id: at === transcript ? FIRST.id : BIG_ID });
  }
});

afterAll(async () => {
  for (const close of opened.reverse()) close();
  for (const child of children) if (child.exitCode === null) child.kill();
  const socket = (await tmux("display -p '#{socket_path}'")).stdout.trim();
  if (socket.startsWith(`${root}/`)) await tmux('kill-server');
  rmSync(root, { recursive: true, force: true });
});

describe('the conversation feed against a real muxify server', () => {
  it('follows a Pane: the first head, the Entries, a live append, a swapped conversation and a resume', async () => {
    const server = startServer(MUXIFY);
    expect(await until(server, ['live', 'sessions-only'])).toMatchObject({ kind: 'live', conversation: true });
    const feed = feedOf(server, pane);

    // (a) the first head has the fixture's id and the count the CLI prints.
    const printed = await printedEntries(pane);
    const first = await eventually(() => feed.held(), 'the first head');
    expect(feed.subscribed[0]).toEqual({ pane, after: null, have: null, watch: false });
    expect(first.id).toBe(FIRST.id);
    expect(first.agent).toBe('claude');
    expect(first.count).toBe(printed.length);

    // (b) the store holds the last N Entries with no gap.
    await eventually(() => (feed.held()!.entries.length === Math.min(printed.length, FIRST_BATCH) ? true : undefined), 'the first batch');
    const indexes = feed.held()!.entries.map((entry) => entry.index);
    expect(indexes).toEqual(printed.slice(-FIRST_BATCH).map((entry) => entry.index));

    // (c) two appended lines are two more Entries within 2 s.
    const before = feed.held()!.entries.length;
    const appended = performance.now();
    appendTurn(transcript, FIRST.id, 'live-append');
    await eventually(() => (feed.held()!.entries.length === before + 2 ? true : undefined), 'two more Entries', 2000);
    console.log(`append to store: ${Math.round(performance.now() - appended)} ms`);
    expect(feed.held()!.entries.slice(-2).map((entry) => [entry.role, entry.text])).toEqual([['user', 'live-append'], ['assistant', 'live-append answered']]);

    // (e) a cancel and a new subscribe with the cursor gets only the Entries after it.
    const cursor = feed.held()!.entries[feed.held()!.entries.length - 1]!.index;
    feed.phase('background');
    appendTurn(transcript, FIRST.id, 'after-background');
    const seen = feed.frames.length;
    feed.phase('active');
    await eventually(() => (feed.held()!.entries.length === before + 4 ? true : undefined), 'the Entries after the return');
    expect(feed.subscribed[1]).toEqual({ pane, after: cursor, have: FIRST.id, watch: false });
    const resumed = feed.frames.slice(seen).map((frame) => parseConversationItem(frame.item)!);
    expect(resumed.filter((item) => item.kind === 'entry').map((item) => (item as { entry: { index: number } }).entry.index)).toEqual([cursor + 1, cursor + 2]);
    expect(feed.held()!.entries.map((entry) => entry.index)).toEqual(Array.from({ length: before + 4 }, (_, i) => indexes[0]! + i));

    // (d) a second conversation replaces the first.
    await point(pane, { file: secondTranscript, id: SECOND.id });
    await eventually(() => (feed.held()!.id === SECOND.id ? true : undefined), 'the second conversation');
    const second = await printedEntries(pane);
    await eventually(() => (feed.held()!.count === second.length ? true : undefined), 'its count');
    expect(feed.held()!.entries.map((entry) => entry.index)).toEqual(second.slice(-FIRST_BATCH).map((entry) => entry.index));
    expect(feed.held()!.entries.length).not.toBe(before + 4);

    feed.stop();
    server.close();
  }, 60_000);

  it('opens an 11 MB Transcript on a 10 Mbit/s link within 1 s, with N Entries, and applies the first batch in 50 ms', async () => {
    const server = startServer(MUXIFY);
    await until(server, ['live']);

    const topic = performance.now();
    await new Promise<void>((done, fail) => {
      const call = server.subscribe({ snapshot: {} }, () => { call.cancel(); done(); });
      call.catch(() => {});
      setTimeout(() => fail(new Error('no snapshot')), 8000);
    });
    const snapshotMs = performance.now() - topic;

    // The time from the subscribe to the whole first batch in the store, over a link of each speed. 10 Mbit/s is an
    // average mobile link and has the limit; 1 Mbit/s, a weak one, is printed only.
    const firstOpen = async (bitsPerSecond: number) => {
      // What an earlier open left on the link is not part of this one.
      await link;
      linkBitsPerSecond = bitsPerSecond;
      const startBytes = channelBytes;
      const start = performance.now();
      const opened = feedOf(server, bigPane);
      await eventually(() => (opened.held()?.entries.length === FIRST_BATCH ? true : undefined), 'the first batch', 30_000);
      const ms = performance.now() - start;
      await new Promise((done) => setTimeout(done, 300));
      linkBitsPerSecond = null;
      return { feed: opened, ms, sent: channelBytes - startBytes };
    };
    const weak = await firstOpen(1_000_000);
    weak.feed.stop();
    const { feed, ms: averageMs, sent } = await firstOpen(10_000_000);
    const items = feed.frames.map((frame) => frame.item);

    // (b) for the big Transcript too: the last N Entries, with no gap.
    const held = feed.held()!;
    expect(held.entries).toHaveLength(FIRST_BATCH);
    expect(held.entries.map((entry) => entry.index)).toEqual(Array.from({ length: FIRST_BATCH }, (_, i) => held.count - FIRST_BATCH + i));
    // Each pushed Entry is cut, which keeps the first open small. The feed then reads the newest cut messages whole,
    // so the held Entries are not cut.
    const pushed = items.flatMap((item) => { const parsed = parseConversationItem(item); return parsed?.kind === 'entry' ? [parsed.entry] : []; });
    expect(pushed.length).toBeGreaterThanOrEqual(FIRST_BATCH);
    expect(pushed.every((entry) => entry.clipped !== null && Buffer.byteLength(entry.text) <= 4096)).toBe(true);

    // The parse and apply of the first batch, alone: the first run has cold code, the next three warm.
    const apply = () => {
      const start = performance.now();
      let state = emptyConversation;
      for (const item of items) state = reduceConversation(state, parseConversationItem(item)!);
      return performance.now() - start;
    };
    const times = [apply(), apply(), apply(), apply()];
    const slowest = Math.max(...times);
    console.log(
      `first open of ${Math.round(readFileSync(bigTranscript).length / 1024 / 1024)} MB: ${sent} bytes on the channel (${items.length} items, ` +
        `${feed.frames.reduce((sum, frame) => sum + frame.bytes, 0)} item bytes), entries ${held.entries.length}/${held.count}, ` +
        `parse+apply (cold first) ${times.map((time) => time.toFixed(2)).join('/')} ms, snapshot first item ${snapshotMs.toFixed(1)} ms, ` +
        `first batch held after ${averageMs.toFixed(0)} ms at 10 Mbit/s, ${weak.ms.toFixed(0)} ms at 1 Mbit/s`,
    );
    expect(averageMs).toBeLessThan(1000);
    expect(held.entries.length).toBeLessThanOrEqual(FIRST_BATCH);
    expect(slowest).toBeLessThan(50);

    feed.stop();
    server.close();
  }, 60_000);

  (MUXIFY_WITHOUT ? it : it.skip)('reports no feed, and sends no subscribe, to a Host CLI without conversation', async () => {
    const server = startServer(MUXIFY_WITHOUT!);
    const state = await until(server, ['live', 'sessions-only']);
    expect(state.kind).toBe('live');
    expect(state).not.toHaveProperty('conversation');

    const subscribed: object[] = [];
    const spy: HostServer = { ...server, subscribe: (payload, onItem) => { subscribed.push(payload); return server.subscribe(payload, onItem); } };
    let last: ConversationFeedState | null = null;
    const { stop } = followConversation(spy, { target: { pane }, watch: false, lifecycle: () => () => {} }, (next) => { last = next; });
    await new Promise((done) => setTimeout(done, 500));

    expect(last).toEqual({ kind: 'no-feed' });
    expect(subscribed).toEqual([]);
    stop();
    server.close();
  }, 30_000);
});
