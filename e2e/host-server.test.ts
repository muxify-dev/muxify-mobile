// e2e: seam:host-server
// e2e proves: `src/ssh/host-server.ts` `src/ssh/host-call.ts` `src/ssh/host-server-channel.ts` `src/browser/read-browser-tabs.ts` `src/ssh/host-upload.ts` `src/topics/host-session-paths.ts` `src/topics/host-write-request.ts` `src/topics/host-writes.ts` `src/topics/request.ts` `src/topics/environment.ts` `src/ssh/__fixtures__/host-server.commit` `e2e/lib/host-server-sandbox.ts`
/**
 * The Host Server link, against a real `muxify server`.
 *
 * Not part of `pnpm test`, which is hermetic:
 *
 *   pnpm e2e:host-server
 *
 * It runs the Host CLI that `(cd ../muxify-shell && make host-cli)` builds, in
 * MUXIFY_HOST_CLI_DIR when set, as the link would over SSH: one exec channel,
 * here a child shell whose stdin, stdout and stderr are the channel's. It
 * checks the handshake, a `ping`, the snapshot subscription's first item and
 * its push of a Topic made on the Host, a clean close, and the requests the
 * phone sends: Host Writes, Go to, Browser Tabs and Attachment uploads.
 *
 * Every command runs against a Muxify of its own: its Topic records, its Config
 * and its tmux server live in a temp folder, which is removed afterwards
 * (e2e/lib/host-server-sandbox.ts).
 */
import { mkdirSync, readFileSync, rmSync } from 'fs';
import { dirname, join } from 'path';

import { browserTabsOn } from '@/browser/read-browser-tabs';
import { attachmentUpload, CHUNK_BYTES } from '@/ssh/host-upload';
import type { AttachmentFile, Upload } from '@/composer/types';
import type { Clock } from '@/lib/clock';
import { createOutbox } from '@/outbox/outbox';
import { callsOn, DEADLINE_MS, hostDoor, type ServerConnections } from '@/ssh/host-call';
import { answerOf } from '@/test-support/run-ask';
import { HostServerError, type HostServer } from '@/ssh/host-server';
import type { Host } from '@/storage/records';
import { shellQuote } from '@/tmux/commands';
import type { TopicId } from '@/topics/environment';
import { rankedSessionPaths, topicSessionPaths } from '@/topics/host-session-paths';
import { environmentRequest, sendEnvironment, type EnvironmentCommand } from '@/topics/host-write-request';
import {
  actionCommand,
  addSessionCommand,
  changeCommand,
  createCommand,
  dropCommand,
  newSessionCommand,
  settleCommand,
  wakeCommand,
} from '@/topics/host-writes';
import { newRequestId, REQUEST_MISMATCH_ERROR } from '@/topics/request';

import { hostServerSandbox, MUXIFY, until } from './lib/host-server-sandbox';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => { throw new Error('this suite gives its own Connections'); } }));

const sandbox = hostServerSandbox('host-server');
const { root, projects, runInShell, startServer } = sandbox;

beforeAll(() => sandbox.start());
afterAll(() => sandbox.stop());

describe('the Host Server link against a real muxify server', () => {
  it('gets hello, a ping answer and the first snapshot, and closes cleanly', async () => {
    const logged: string[] = [];
    const server = startServer((line) => logged.push(line));

    const state = await until(server, ['live', 'sessions-only']);
    const version = (await runInShell(`${shellQuote(MUXIFY)} --version`)).stdout.trim();
    console.log(`Host Server: ${logged.join('; ')}`);
    expect(state).toMatchObject({ kind: 'live', build: version, protocol: 2 });
    const own = logged.filter((line) => !line.startsWith('stderr: '));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/^live in \d+\.\d s \(find muxify \d+\.\d, channel and hello \d+\.\d\): /);
    expect(own[0]).toContain(`: ${version}, protocol 2`);
    // The server's stderr comes into the Log, and it names the phone that said hello.
    expect(logged).toContain('stderr: muxify server: Muxify e2e build 1 speaks protocol 2');

    await expect(server.request({ ping: {} })).resolves.toEqual({});

    const first = await new Promise<unknown>((done, fail) => {
      const subscription = server.subscribe({ snapshot: {} }, (item) => {
        done(item);
        subscription.cancel();
      });
      subscription.catch(fail);
    });
    expect(first).toMatchObject({ sidebar: expect.any(Object), sessions: [expect.objectContaining({ name: '0' })] });

    const pending = server.request({ snapshot: {} });
    server.close();
    await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
    expect(server.state()).toEqual({ kind: 'closed' });
  }, 30_000);

  it('pushes a Topic that `muxify topic new` makes on the Host to the open snapshot subscription', async () => {
    const server = startServer();
    await until(server, ['live']);
    const items: unknown[] = [];
    const subscription = server.subscribe({ snapshot: {} }, (item) => items.push(item));
    subscription.catch(() => {});
    const has = (label: string) => items.some((item) => JSON.stringify(item).includes(JSON.stringify(label)));
    try {
      await waitUntil(() => items.length > 0, 'the first snapshot');
      expect(has('Made on the Host')).toBe(false);
      expect((await runInShell(`${shellQuote(MUXIFY)} topic new 'Made on the Host' --json`)).exitCode).toBe(0);
      await waitUntil(() => has('Made on the Host'), 'a push with the new Topic');
    } finally {
      subscription.cancel();
      server.close();
    }
  }, 30_000);

  it('takes every Host Write of the phone as MuxifyCore decodes it, once per Request id', async () => {
    const server = startServer();
    await until(server, ['live']);
    const HOST = { id: 'sandbox', displayName: 'Sandbox' } as Host;
    const connections = { onServer: <T,>(_host: Host, work: (on: HostServer) => Promise<T>) => work(server) };
    /** One write: its `ok`, or the code and the TopicFailure kind it ended with. A bad shape ends `invalid`. */
    const write = async (command: EnvironmentCommand | { error: string }, topic?: TopicId) => {
      if ('error' in command) throw new Error(String(command.error));
      try {
        return { ok: await server.request(environmentRequest({ command, ...(topic === undefined ? {} : { target: { topic } }), request: newRequestId() })) };
      } catch (error) {
        if (!(error instanceof HostServerError)) throw error;
        return { code: error.code, kind: (error.topic_failure as { kind?: string } | undefined)?.kind, message: error.message };
      }
    };
    const decoded = (result: { code?: string; kind?: string }) => {
      expect(result.code).not.toBe('invalid');
      expect(result.code).not.toBe('unsupported');
      expect(result.kind).not.toBe('unsupported');
    };

    // New Topic: a second send of the same id makes no second Topic; other arguments with it clash.
    const request = newRequestId();
    const create = { command: createCommand('Live Writes'), request };
    const made = await sendEnvironment(HOST, create, () => {}, connections);
    expect(made).toEqual({ kind: 'answered', answer: { changed: expect.objectContaining({ created: true, topic_id: request }) } });
    await expect(sendEnvironment(HOST, create, () => {}, connections)).resolves.toEqual(made);
    await expect(sendEnvironment(HOST, { command: createCommand('Live Other'), request }, () => {}, connections))
      .resolves.toEqual({ kind: 'failed', error: REQUEST_MISMATCH_ERROR });
    const topic = request as unknown as TopicId;
    const listed = answerOf(await callsOn(server).firstPush({ snapshot: {} }, (item) => item as { unpinned: { below: { topic?: { label: string } }[] } }));
    expect(JSON.stringify(listed).match(/"label":"Live Writes"/g)).toHaveLength(1);

    // Edit Topic.
    for (const change of [
      { field: 'title' as const, title: 'Live Writes 2' },
      { field: 'note' as const, note: 'a note' },
      { field: 'note' as const, note: null },
    ]) {
      expect(await write(changeCommand(change), topic)).toMatchObject({ ok: expect.anything() });
    }

    // Add a Session, with its exact name, and a Go to pick's Session in no Topic.
    expect(await write(addSessionCommand({ directory: root, worktree: null }, { chosenName: 'live' }), topic))
      .toEqual({ ok: { changed: expect.objectContaining({ session_name: expect.stringMatching(/^live\//) }) } });
    expect(await write(newSessionCommand(root, 'live-free')))
      .toEqual({ ok: { changed: expect.objectContaining({ session_name: 'live-free' }) } });

    // The card's menu orders and a drop: each decodes, though the Host may refuse one where the card is.
    for (const action of ['mark-read', 'mark-unread', 'unbench', 'bench'] as const) {
      decoded(await write(actionCommand(action, 'topic'), topic));
    }
    const live = '$0' as never;
    decoded(await write(dropCommand({ side: 'after', anchor: { kind: 'live-session', session: live } }), topic));

    // Settle with the Sessions the Host offers, then the wakes.
    const choices = (await server.request({ topic_choices: { action: 'settle', target: { topic: { id: topic } } } })) as { sessions: object[] };
    expect(choices.sessions).toHaveLength(1);
    expect(await write(settleCommand(choices.sessions, false), topic)).toMatchObject({ ok: expect.anything() });
    expect(await write(wakeCommand('reopen'), topic)).toMatchObject({ ok: expect.anything() });
    decoded(await write(wakeCommand('start-fresh'), topic));

    server.close();
  }, 60_000);

  it('ranks Session Paths for Go to, lists a Topic\'s folder choices, and records a visit', async () => {
    const server = startServer();
    await until(server, ['live']);
    const folder = join(projects, "go to's folder");
    mkdirSync(folder);
    mkdirSync(join(projects, 'another'));
    expect((await runInShell(`${shellQuote(MUXIFY)} session-paths refresh`)).exitCode).toBe(0);
    try {
      await goToRows(server, folder);
    } finally {
      server.close();
    }
  }, 60_000);

  it("lists every http and https Browser Tab of a Window, Host-only Tabs too (ADR 0062)", async () => {
    const HOST = { id: 'sandbox', displayName: 'Sandbox' } as Host;
    const server = startServer();
    await until(server, ['live']);
    const connections: ServerConnections = { onServer: (_host, work) => work(server) };
    const window = (await runInShell("tmux new-window -d -P -F '#{window_id}' -t 0:")).stdout.trim();
    // As desktop Muxify stores them: the URLs in the Window's options, with the active Tab's index.
    const urls = ['http://localhost:3000/', 'http://100.101.102.103:8080/', 'https://github.com/', 'http://192.168.1.10:8080/'];
    await runInShell(`tmux set-option -wq -t ${shellQuote(window)} @muxify_tabs ${shellQuote(urls.join(' '))} \\; ` +
      `set-option -wq -t ${shellQuote(window)} @muxify_active_tab 1`);
    try {
      expect(await browserTabsOn(HOST, window, connections)).toEqual({
        kind: 'listed',
        tabs: [
          { url: 'http://localhost:3000/', title: '', active: false },
          { url: 'http://100.101.102.103:8080/', title: '', active: true },
          { url: 'https://github.com/', title: '', active: false },
          { url: 'http://192.168.1.10:8080/', title: '', active: false },
        ],
      });
      // A Window whose Browser has no Tabs lists none; a Window that is gone fails with the Host's reason.
      const plain = (await runInShell("tmux display -p -t 0:0 '#{window_id}'")).stdout.trim();
      expect(await browserTabsOn(HOST, plain, connections)).toEqual({ kind: 'listed', tabs: [] });
      expect(await browserTabsOn(HOST, '@9999', connections)).toEqual({ kind: 'failed', error: expect.stringContaining('@9999') });
    } finally {
      await runInShell(`tmux kill-window -t ${shellQuote(window)}`);
      server.close();
    }
  }, 60_000);

  it('uploads a binary Attachment in pipelined chunks, and the Host has the same bytes', async () => {
    const server = startServer();
    await until(server, ['live']);
    // Every byte value, over more chunks than wait at one time.
    const data = Uint8Array.from({ length: 17 * CHUNK_BYTES + 7 }, (_, index) => (index * 31 + (index >> 8)) % 256);
    let at = 0;
    const file: AttachmentFile = {
      id: 'e2e-upload', uri: '', name: "a 'quoted' $(touch NO).bin", size: data.length, image: false, dispose: () => {},
      open: () => ({ readBytes: (length) => data.subarray(at, (at += length)), close: () => {} }),
    };
    const progress: number[] = [];
    const script = jest.fn<Promise<string>, Parameters<Upload>>();
    try {
      const path = await attachmentUpload(() => server, script)(file, new AbortController().signal, ({ sent }) => progress.push(sent));
      try {
        expect(script).not.toHaveBeenCalled();
        expect(path.endsWith("/a 'quoted' $(touch NO).bin")).toBe(true);
        expect(new Uint8Array(readFileSync(path))).toEqual(data);
        expect(progress.at(-1)).toBe(data.length);
      } finally {
        rmSync(dirname(path), { recursive: true, force: true });
      }
    } finally {
      server.close();
    }
  }, 60_000);
});

/** The system clock, 100 times as fast: the Deadlines of 10 s and 20 s pass in 100 ms and 200 ms of real time. */
const FAST = 100;
const fastClock: Clock = {
  now: () => Date.now() * FAST,
  after: (ms, fire) => setTimeout(fire, ms / FAST),
  cancel: (timer) => { if (timer !== null) clearTimeout(timer as ReturnType<typeof setTimeout>); },
};

describe('the Deadlines of the Host door, against a real muxify server that does not answer', () => {
  const HOST = { id: 'sandbox', displayName: 'Sandbox' } as Host;

  it('ends a read at its Deadline, and a write in doubt at its own, and a late answer applies once', async () => {
    const server = startServer();
    try {
      await until(server, ['live']);
      const connections: ServerConnections = { onServer: (_host, work) => work(server) };
      const door = hostDoor(connections, fastClock);
      const outbox = createOutbox(HOST, fastClock);
      sandbox.stallWrites(true);

      // A read: no answer in 10 s (here 100 ms) fails, and the screen offers Try again.
      const readStart = Date.now();
      const read = await door.read(HOST, { session_paths: {} }, (json) => json);
      const readTook = (Date.now() - readStart) * FAST;
      expect(read).toMatchObject({ kind: 'failed', reason: 'The Host did not answer in 10 s.', hostProblem: false });
      expect(readTook).toBeGreaterThanOrEqual(DEADLINE_MS.read * 0.9);
      expect(readTook).toBeLessThan(DEADLINE_MS.write);

      // A write: no answer in 20 s is in doubt, never failed, and its Outbox Entry says so.
      const request = newRequestId();
      const writeStart = Date.now();
      const id = outbox.put({
        kind: 'write', target: 'host', via: door,
        write: environmentRequest({ command: createCommand('Deadline Topic'), request }),
      });
      await waitUntil(() => outbox.view(id).kind === 'in-doubt', 'the in-doubt Entry');
      expect((Date.now() - writeStart) * FAST).toBeGreaterThanOrEqual(DEADLINE_MS.write * 0.9);

      // The late answer: the Host gets the write after all, and the same Entry is confirmed, with one Topic.
      sandbox.stallWrites(false);
      await waitUntil(() => outbox.view(id).kind === 'confirmed', 'the late answer');
      expect(outbox.view(id)).toMatchObject({ kind: 'confirmed', answer: { changed: expect.objectContaining({ created: true, topic_id: request }) } });
      const listed = answerOf(await door.firstPush(HOST, { snapshot: {} }, (item) => JSON.stringify(item)));
      expect(listed.match(/"label":"Deadline Topic"/g)).toHaveLength(1);
    } finally {
      sandbox.stallWrites(false);
      server.close();
    }
  }, 60_000);
});

/** Waits, up to 10 s, until `done` holds. */
async function waitUntil(done: () => boolean, what: string) {
  for (const deadline = Date.now() + 10_000; !done(); await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (Date.now() > deadline) throw new Error(`${what} did not come in 10 s.`);
  }
}

/** Go to's rows and visits, and Add a Session's rows, on one live Host Server. */
async function goToRows(server: HostServer, folder: string) {
  const HOST = { id: 'sandbox', displayName: 'Sandbox' } as Host;
  const connections: ServerConnections = { onServer: (_host, work) => work(server) };

  // A visit ranks the folder first for an empty field; a folder that is not there is refused.
  await expect(server.request({ visit_session_path: { folder } })).resolves.toEqual({});
  await expect(server.request({ visit_session_path: { folder: join(root, 'missing') } })).rejects.toBeInstanceOf(HostServerError);
  const ranked = answerOf(await rankedSessionPaths(HOST, '', connections));
  expect(ranked.map((row) => row.directory)).toEqual(expect.arrayContaining([folder, join(projects, 'another')]));
  expect(ranked[0]).toMatchObject({ directory: folder, lastVisit: expect.any(String) });
  // Text is ranked by the Host's match.
  const matched = answerOf(await rankedSessionPaths(HOST, 'anoth', connections));
  expect(matched[0]).toMatchObject({ directory: join(projects, 'another') });

  // A Topic's rows name the Topic, and say which folders are in it.
  const request = newRequestId();
  await sendEnvironment(HOST, { command: createCommand('Live Go to'), request }, () => {}, connections);
  const topic = request as unknown as TopicId;
  const add = addSessionCommand({ directory: folder, worktree: null }, { chosenName: 'goto' });
  if ('error' in add) throw new Error(String(add.error));
  await expect(server.request(environmentRequest({ command: add, target: { topic }, request: newRequestId() })))
    .resolves.toMatchObject({ changed: expect.anything() });
  const choices = answerOf(await topicSessionPaths(HOST, topic, connections));
  expect(choices).toContainEqual(expect.objectContaining({ directory: folder, inThisTopic: true }));
  expect(choices).toContainEqual(expect.objectContaining({ directory: join(projects, 'another'), inThisTopic: false }));
}
