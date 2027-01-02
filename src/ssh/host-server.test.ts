import { readFileSync } from 'fs';
import { join } from 'path';

import { createTestClock } from '@/lib/test-clock';
import { bytesToUtf8 } from '@/lib/utf8';
import type { HostCliInstall } from '@/topics/host-cli-install';

import { createHostServer, HostServerError, PHONE_CAPABILITIES, type OpenServerChannel } from './host-server';
import {
  createFrameReader,
  HELLO_TIMEOUT_MS,
  MAX_PREAMBLE_BYTES,
  PING_AFTER_MS,
  PUSH_WINDOW_MS,
  SLOW_PING_MS,
  STDERR_LOG_LINES,
  type ServerChannelEvents,
} from './host-server-channel';

/**
 * The frames MuxifyCore's tests pin, copied from
 * `muxify-shell/Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures/Protocol`.
 * They are the contract: the phone must read every server frame there and
 * write its own frames the way they are written there. Of `3-colour-reports`
 * only the server's protocol 2 `hello` is copied: the phone sends no `colours`
 * and no `focus`. `5-board` adds the capability `board`, which the phone
 * requires since it shows Board Sessions. `7-bench-line` adds `bench-line`, which the
 * phone requires since it draws the Bench line.
 */
function fixture(name: '1-first-server' | '2-phone' | '3-colour-reports' | '5-board' | '7-bench-line'): string[] {
  const text = readFileSync(join(__dirname, '__fixtures__', 'host-server', name, 'frames.jsonl'), 'utf8');
  return text.split('\n').filter((line) => line.length > 0);
}

const FIRST = fixture('1-first-server');
const PHONE = fixture('2-phone');
const COLOURS = fixture('3-colour-reports');
const BOARD = fixture('5-board');
const BENCH_LINE = fixture('7-bench-line');

/** The fixture's frame on `line` (from 1), with its id changed to `id`, as a line the server sends. */
function line(frames: string[], at: number, id?: number): string {
  const frame = JSON.parse(frames[at - 1] as string) as { id: number };
  return `${JSON.stringify(id === undefined ? frame : { ...frame, id })}\n`;
}

/** A server `hello` that also declares `board` and `bench-line`, as a Host CLI from `7-bench-line` on does. */
function withBoard(hello: string): string {
  const frame = JSON.parse(hello) as { hello: { capabilities: string[] } };
  return `${JSON.stringify({ ...frame, hello: { ...frame.hello, capabilities: [...frame.hello.capabilities, 'board', 'bench-line'] } })}\n`;
}

const FIRST_SERVER_HELLO = line(FIRST, 1);
/** The `2-phone` server's protocol 1 `hello`, from a Host CLI that also has `board`. */
const SERVER_HELLO = withBoard(line(PHONE, 1));

/** A server's `hello` with every capability the phone uses, offering `min_protocol`…`protocol`, or `protocol` alone. */
function offering(protocol: number, min?: number, build = 'muxify next'): string {
  const hello = { build, capabilities: [...PHONE_CAPABILITIES], ...(min === undefined ? {} : { min_protocol: min }), protocol };
  return `${JSON.stringify({ hello, id: 0, kind: 'hello' })}\n`;
}
const BUILD = 'Muxify 1.0.0 build 1';
const PATH = '/usr/local/bin/muxify';

/** A `muxify server` on an exec channel, which the test scripts frame by frame. */
interface FakeChannel {
  command: string;
  /** The frames the phone wrote, parsed. */
  sent: Record<string, unknown>[];
  closed: boolean;
  print(text: string): void;
  printError(text: string): void;
  exit(code?: number): void;
}

const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

function setup(options: { path?: string | null; version?: string } = {}) {
  const clock = createTestClock();
  const channels: FakeChannel[] = [];
  const logged: string[] = [];
  const state = { path: options.path === undefined ? PATH : options.path, forgotten: 0, connected: true };

  const open: OpenServerChannel = (command, events: ServerChannelEvents) => {
    let partial = '';
    const channel: FakeChannel = {
      command,
      sent: [],
      closed: false,
      print: (text) => events.onData(encode(text)),
      printError: (text) => events.onStderr(encode(text)),
      exit: (code) => {
        channel.closed = true;
        events.onClosed(code);
      },
    };
    channels.push(channel);
    return Promise.resolve({
      write(bytes) {
        partial += bytesToUtf8(bytes);
        const lines = partial.split('\n');
        partial = lines.pop() ?? '';
        for (const text of lines) channel.sent.push(JSON.parse(text) as Record<string, unknown>);
      },
      close() {
        channel.closed = true;
        return Promise.resolve();
      },
    });
  };

  const server = createHostServer({
    open,
    locate: () => Promise.resolve(state.path),
    forget: () => {
      state.forgotten += 1;
    },
    version: () => Promise.resolve(options.version ?? ''),
    connected: () => state.connected,
    build: BUILD,
    clock,
    say: (text) => logged.push(text),
  });

  const channel = (at = channels.length - 1): FakeChannel => {
    const found = channels[at];
    if (!found) throw new Error(`no channel ${at}`);
    return found;
  };

  /** The server's side of the handshake, on the latest channel. */
  async function answer(hello = SERVER_HELLO): Promise<FakeChannel> {
    await settle();
    const opened = channel();
    opened.print(`MUXIFY-PROTOCOL\n${hello}`);
    await settle();
    return opened;
  }

  return { clock, channels, channel, logged, state, server, answer };
}

/** Lets every promise that can settle, settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The requests the phone wrote, without its `hello`. */
const requests = (channel: FakeChannel) => channel.sent.filter((frame) => frame.kind !== 'hello');

describe('the Host Server link', () => {
  describe('the wire', () => {
    it('runs the probed muxify’s `server` on an exec channel', async () => {
      const { channel } = setup({ path: '/Users/me/.local/bin/muxify' });
      await settle();

      expect(channel().command).toBe("'/Users/me/.local/bin/muxify' server");
    });

    it('skips the shell’s output before MUXIFY-PROTOCOL, also when it comes in pieces', async () => {
      const { server, channel } = setup();
      await settle();

      channel().print('Last login: Mon Nov 17\r\nWelcome to the Host\nMUXIFY-PRO');
      channel().print(`TOCOL\n${SERVER_HELLO.slice(0, 20)}`);
      channel().print(SERVER_HELLO.slice(20));
      await settle();

      expect(server.state()).toEqual({ kind: 'live', build: 'muxify 1a2b3c4 1763100000', protocol: 1 });
    });

    it('logs the byte count and the first line when MUXIFY-PROTOCOL never comes in the first 64 KiB', async () => {
      const { channel, logged } = setup();
      await settle();

      channel().print(`a profile that talks\n${'x'.repeat(MAX_PREAMBLE_BYTES)}\n`);
      await settle();

      expect(channel(0).closed).toBe(true);
      expect(logged[0]).toMatch(/the shell printed 655\d\d bytes before it, first "a profile that talks"/);
    });

    it('decodes a frame split inside a UTF-8 character with the phone’s own decoder', () => {
      const reader = createFrameReader();
      const bytes = new TextEncoder().encode('MUXIFY-PROTOCOL\n{"id":1,"title":"Café ☕"}\n');
      const cut = bytes.indexOf(0xe2) + 1;

      const lines = [...reader.feed(bytes.slice(0, cut)), ...reader.feed(bytes.slice(cut))];

      // 29 bytes with the newline: the size is the wire's, not the string's 26 characters.
      expect(lines).toEqual([{ text: '{"id":1,"title":"Café ☕"}', bytes: 29 }]);
    });

    it('keeps stderr apart from the frames and quotes its last line when the channel fails', async () => {
      const { channel, logged, answer } = setup();
      await answer();

      channel().printError('muxify server: speaks protocols 1 to 1\nmuxify server: lost tmux\n');
      channel().exit(1);
      await settle();

      expect(logged).toContain('the channel failed: the channel closed, exit 1; last stderr line: "muxify server: lost tmux"');
    });

    it('closes a channel that sends a line that is not JSON, or a frame with no id', async () => {
      const { channel, answer, logged } = setup();
      await answer();

      channel().print('not json\n');
      await settle();

      expect(channel(0).closed).toBe(true);
      expect(logged.join('\n')).toMatch(/a line that is not JSON/);
    });
  });

  describe('the handshake', () => {
    it('answers the server’s hello with protocol 1, its build and its capabilities, and no nonce', async () => {
      const { channel, answer } = setup();
      await answer();

      const phoneHello = JSON.parse(withBoard(line(PHONE, 2))) as { hello: { capabilities: string[] } };
      expect(channel().sent[0]).toEqual({
        id: 0,
        kind: 'hello',
        hello: { protocol: 1, build: BUILD, capabilities: [...phoneHello.hello.capabilities, 'go-to', 'conversation', 'approvals', 'turn-spans', 'topic-windows', 'agent-phase', 'subagents', 'tasks', 'sort-keys', 'say-request', 'edit-tabs', 'reopen-tabs', 'place-after', 'recaps'] },
      });
      expect([...phoneHello.hello.capabilities, 'go-to', 'conversation', 'approvals', 'turn-spans', 'topic-windows', 'agent-phase', 'subagents', 'tasks', 'sort-keys', 'say-request', 'edit-tabs', 'reopen-tabs', 'place-after', 'recaps']).toEqual([...PHONE_CAPABILITIES]);
    });

    it.each([
      { offers: '1 to 1', hello: SERVER_HELLO, protocol: 1 },
      { offers: '2 to 2', hello: line(BENCH_LINE, 1), protocol: 2 },
      { offers: '2 to 2, with the colour reports', hello: withBoard(line(COLOURS, 1)), protocol: 2 },
      { offers: '1 to 2', hello: offering(2, 1, 'muxify 1a2b3c4 1763100000'), protocol: 2 },
      { offers: '2 alone, with no min_protocol', hello: offering(2, undefined, 'muxify 1a2b3c4 1763100000'), protocol: 2 },
      { offers: '1 to 3', hello: offering(3, 1, 'muxify 1a2b3c4 1763100000'), protocol: 2 },
    ])('is live on the highest protocol both speak, which its hello carries, with a server that offers $offers', async ({ hello, protocol }) => {
      const { server, channel, logged, answer } = setup();
      await answer(hello);

      expect(channel().sent[0]).toMatchObject({ id: 0, kind: 'hello', hello: { protocol } });
      expect(server.state()).toEqual({ kind: 'live', build: 'muxify 1a2b3c4 1763100000', protocol,
        ...(hello.includes('"go-to"') ? { goTo: true } : {}),
        ...(hello.includes('"conversation"') ? { conversation: true } : {}),
        ...(hello.includes('"topic-windows"') ? { topicWindows: true } : {}),
        ...(hello.includes('"edit-tabs"') ? { editTabs: true } : {}),
        ...(hello.includes('"reopen-tabs"') ? { reopenTabs: true } : {}),
        ...(hello.includes('"place-after"') ? { placeAfter: true } : {}),
        ...(hello.includes('"say-request"') ? { sayRequest: true } : {}),
      });
      expect(logged).toEqual([`live in 0.0 s (find muxify 0.0, channel and hello 0.0): muxify 1a2b3c4 1763100000, protocol ${protocol}${hello.includes('"conversation"') ? ', conversation' : ''}`]);
    });

    it('takes say-request only with conversation, as a Say has no conversation to name without it', async () => {
      const { server, answer } = setup();
      const hello = { build: 'muxify 1a2b3c4 1763100000', capabilities: PHONE_CAPABILITIES.filter((one) => one !== 'conversation'), protocol: 2 };
      await answer(`${JSON.stringify({ hello, id: 0, kind: 'hello' })}\n`);

      expect(server.state()).toMatchObject({ kind: 'live', protocol: 2 });
      expect(server.state()).not.toHaveProperty('sayRequest');
    });

    it('is live with conversation on the pinned conversation hello, and the phone declares it', async () => {
      const { server, channel, logged, answer } = setup();
      await answer(`${readFileSync(join(__dirname, '__fixtures__', 'host-server', '8-conversation', 'frames.jsonl'), 'utf8').split('\n')[0]}\n`);

      expect(channel().sent[0]).toMatchObject({ hello: { capabilities: expect.arrayContaining(['conversation']) } });
      expect(server.state()).toEqual({ kind: 'live', build: 'muxify 1a2b3c4 1763100000', protocol: 2, goTo: true, conversation: true });
      expect(logged).toEqual(['live in 0.0 s (find muxify 0.0, channel and hello 0.0): muxify 1a2b3c4 1763100000, protocol 2, conversation']);
    });

    it('is live with topicWindows on the pinned Topic Windows hello, and only then, and the phone declares it', async () => {
      const declared = setup();
      await declared.answer(`${readFileSync(join(__dirname, '__fixtures__', 'host-server', '13-topic-windows', 'frames.jsonl'), 'utf8').split('\n')[0]}\n`);
      expect(declared.channel().sent[0]).toMatchObject({ hello: { capabilities: expect.arrayContaining(['topic-windows']) } });
      expect(declared.server.state()).toEqual({ kind: 'live', build: 'muxify 1a2b3c4 1763100000', protocol: 2, goTo: true, conversation: true, topicWindows: true });

      const undeclared = setup();
      await undeclared.answer(withBoard(line(PHONE, 2)));
      expect(undeclared.server.state()).not.toHaveProperty('topicWindows');
    });

    it('declares approvals, which the pinned Approval hello of the phone carries, so the Host sends Approvals and takes answers', async () => {
      const { channel, answer } = setup();
      const frames = readFileSync(join(__dirname, '__fixtures__', 'host-server', '9-approvals', 'frames.jsonl'), 'utf8').split('\n');
      await answer(`${frames[0]}\n`);

      const pinned = JSON.parse(frames[1]!) as { hello: { capabilities: string[] } };
      expect(channel().sent[0]).toMatchObject({ hello: { capabilities: expect.arrayContaining(pinned.hello.capabilities) } });
    });

    it('is live, and logs how long the start took, the server’s build and its protocol', async () => {
      const { clock, server, logged, answer } = setup();
      await settle();
      clock.advance(3_100);
      await answer();

      expect(server.state()).toEqual({ kind: 'live', build: 'muxify 1a2b3c4 1763100000', protocol: 1 });
      expect(logged).toEqual(['live in 3.1 s (find muxify 0.0, channel and hello 3.1): muxify 1a2b3c4 1763100000, protocol 1']);
    });

    it('is Sessions only, too old, with a server from before `board`, which shows no Board Sessions', async () => {
      const { server, logged, answer } = setup();
      await answer(line(PHONE, 1));

      expect(server.state()).toMatchObject({ kind: 'sessions-only', tooOld: 'host' });
      expect(logged).toContain('muxify 1a2b3c4 1763100000 lacks the capabilities board, bench-line');
    });

    it('is Sessions only, too old, with a server from before `bench-line`, which would send the in_play form', async () => {
      const { server, logged, answer } = setup();
      await answer(line(BOARD, 1));

      expect(server.state()).toMatchObject({ kind: 'sessions-only', tooOld: 'host' });
      expect(logged).toContain('muxify 1a2b3c4 1763100000 lacks the capabilities bench-line');
    });

    it('is Sessions only, too old, when the server lacks a capability the phone uses', async () => {
      const { server, channel, logged, answer } = setup();
      await answer(FIRST_SERVER_HELLO);

      expect(server.state()).toEqual({
        kind: 'sessions-only',
        reason: "the Host's muxify is too old (muxify 1a2b3c4 1763100000)",
        tooOld: 'host',
      });
      expect(channel().closed).toBe(true);
      expect(logged).toContain("Sessions only: the Host's muxify is too old (muxify 1a2b3c4 1763100000)");
    });

    it('says the phone is too old when every protocol of the server is above the phone’s', async () => {
      const { server, channel, logged, answer } = setup();
      await answer(offering(3, 3));

      expect(server.state()).toEqual({
        kind: 'sessions-only',
        reason: "Muxify Mobile is too old for the Host's muxify (muxify next). Update the app.",
        tooOld: 'phone',
      });
      expect(channel().sent).toEqual([]);
      expect(channel().closed).toBe(true);
      expect(logged).toContain("Sessions only: Muxify Mobile is too old for the Host's muxify (muxify next). Update the app.");
    });

    it('says the Host’s muxify is too old when every protocol of the server is below the phone’s', async () => {
      const { server, channel, answer } = setup();
      await answer(offering(0, 0, 'muxify old'));

      expect(server.state()).toEqual({ kind: 'sessions-only', reason: "the Host's muxify is too old (muxify old)", tooOld: 'host' });
      expect(channel().sent).toEqual([]);
    });

    it('is too old, naming the `--version` line, when `muxify` exits 2 before hello', async () => {
      const { server, channel, logged } = setup({ version: 'muxify 0aa0aa0 1700000000' });
      await settle();

      channel().printError("muxify: unknown command 'server'\n");
      channel().exit(2);
      await settle();

      expect(server.state()).toEqual({
        kind: 'sessions-only',
        reason: "the Host's muxify is too old (muxify 0aa0aa0 1700000000)",
        tooOld: 'host',
      });
      expect(logged).toEqual([
        "stderr: muxify: unknown command 'server'",
        `the channel failed: the Host Server did not start: the shell printed 0 bytes before it, exit 2; last stderr line: "muxify: unknown command 'server'"`,
        "Sessions only: the Host's muxify is too old (muxify 0aa0aa0 1700000000)",
      ]);
    });

    it('is Sessions only when no hello comes within 10 s', async () => {
      const { server, clock, channel } = setup();
      await settle();

      clock.advance(HELLO_TIMEOUT_MS);
      await settle();

      expect(server.state()).toEqual({ kind: 'sessions-only', reason: 'the Host Server did not answer' });
      expect(channel().closed).toBe(true);
    });
  });

  describe('requests', () => {
    it('numbers its requests from 1 and resolves each with the ok of its end', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = server.request({ ping: {} });
      await settle();
      channel().print(line(FIRST, 6));

      await expect(asked).resolves.toEqual({});
      expect(requests(channel())).toEqual([JSON.parse(line(FIRST, 3))]);
    });

    it('waits while the server starts, and sends after the handshake', async () => {
      const { server, channel, answer } = setup();

      const asked = server.request({ ping: {} });
      await answer();
      channel().print(line(FIRST, 6));

      await expect(asked).resolves.toEqual({});
    });

    it('rejects with each error code and its message', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = Array.from({ length: 8 }, () => server.request({ ping: {} }));
      for (const settled of asked) settled.catch(() => {});
      await settle();
      for (const at of [6, 7, 8, 9, 10, 11]) channel().print(line(FIRST, at));
      await settle();

      await expect(asked[0]).resolves.toEqual({});
      const codes = await Promise.all(
        asked.slice(3).map((call) => call.then(() => null, (error: HostServerError) => [error.code, error.message])),
      );
      expect(codes).toEqual([
        ['unsupported', 'this muxify does not know the request frob'],
        ['invalid', 'm'],
        ['cancelled', 'cancelled'],
        ['unavailable', 'the subscriber fell behind'],
        ['failed', 'm'],
      ]);
    });

    it('carries the topic_failure of a failed environment request', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = Array.from({ length: 4 }, () => server.request({ ping: {} }));
      for (const settled of asked) settled.catch(() => {});
      await settle();
      channel().print(line(PHONE, 6, 4));
      await settle();

      const error = (await asked[3]?.catch((thrown: unknown) => thrown)) as HostServerError;
      expect(error).toBeInstanceOf(HostServerError);
      expect(error.code).toBe('failed');
      expect(error.topic_failure).toMatchObject({ kind: 'request_clash', phase: 'nothing_changed' });
    });

    it('sends cancel for a request that went out', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = server.request({ ping: {} });
      asked.catch(() => {});
      await settle();
      asked.cancel();
      channel().print(line(FIRST, 9, 1));

      expect(channel().sent.at(-1)).toEqual(JSON.parse(line(FIRST, 12, 1)));
      await expect(asked).rejects.toMatchObject({ code: 'cancelled' });
    });

    it('fails every waiting request and subscription at once with unavailable when the channel ends', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = server.request({ ping: {} });
      const watched = server.subscribe({ snapshot: {} }, () => {});
      await settle();
      channel().exit();

      await expect(asked).rejects.toMatchObject({ code: 'unavailable' });
      await expect(watched).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('answers a request from the server with unsupported', async () => {
      const { channel, answer } = setup();
      await answer();

      channel().print('{"id":1,"kind":"request","request":{"claim_open":{}}}\n');

      expect(channel().sent.at(-1)).toEqual({
        id: 1,
        kind: 'end',
        end: { error: { code: 'unsupported', message: 'the phone serves no request from the Host Server' } },
      });
    });
  });

  describe('subscriptions', () => {
    it('delivers the first item, holding the whole state, and every later one', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const items: unknown[] = [];
      void server.subscribe({ snapshot: {} }, (item) => items.push(item)).catch(() => {});
      await settle();
      channel().print(line(PHONE, 22, 1));
      channel().print(line(PHONE, 23, 1));

      expect(requests(channel())).toEqual([JSON.parse(line(PHONE, 21, 1))]);
      expect(items).toHaveLength(2);
      expect(items[0]).toMatchObject({ no_topic: ['$1'], sidebar: { sessions: true, topics: true } });
      expect(items[1]).toMatchObject({ no_topic: [], unpinned: { places: [{ topic: { id: 't1' } }] } });
    });

    it('delivers a null item when the Topic is gone', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const items: unknown[] = [];
      void server.subscribe({ topic: { id: 't' } }, (item) => items.push(item)).catch(() => {});
      await settle();
      channel().print(line(PHONE, 10, 1));
      channel().print(line(PHONE, 11, 1));

      expect(requests(channel())).toEqual([JSON.parse(line(PHONE, 9, 1))]);
      expect(items[0]).toMatchObject({ topic: { title: 'Ship' } });
      expect(items[1]).toBeNull();
    });
  });

  describe('the Log', () => {
    const end = (id: number, body: object) => `${JSON.stringify({ id, kind: 'end', end: body })}\n`;
    const item = (id: number, body: object) => `${JSON.stringify({ id, kind: 'item', item: body })}\n`;

    it('says each request when it ends: its kind, time, size and result, and never what it carried', async () => {
      const { clock, server, channel, logged, answer } = setup();
      await answer();
      logged.length = 0;

      const asked = server.request({ environment: { command: { create: { title: 'Secret plan' } }, request: 'r1', version: 2 } });
      asked.catch(() => {});
      await settle();
      clock.advance(2_400);
      const frame = end(1, { error: { code: 'failed', message: 'no such Topic' } });
      channel().print(frame);
      await settle();

      expect(logged).toEqual([`#1 environment create 2.4 s, ${frame.length} B, error failed: no such Topic`]);
    });

    it('says a ping only when it is slow', async () => {
      const { clock, server, channel, logged, answer } = setup();
      await answer();
      logged.length = 0;

      void server.request({ ping: {} });
      await settle();
      clock.advance(SLOW_PING_MS - 1);
      channel().print(end(1, { ok: {} }));
      void server.request({ ping: {} });
      await settle();
      clock.advance(SLOW_PING_MS + 300);
      channel().print(end(2, { ok: {} }));
      await settle();

      expect(logged).toEqual([`#2 ping 0.8 s, ${end(2, { ok: {} }).length} B, ok`]);
    });

    it('says when a subscription’s first item came, then what its pushes brought once a minute', async () => {
      const { clock, server, channel, logged, answer } = setup();
      await answer();
      logged.length = 0;

      void server.subscribe({ topic: { id: 't-secret' } }, () => {}).catch(() => {});
      await settle();
      clock.advance(800);
      const first = item(1, { topic: { title: 'Ship' } });
      channel().print(first);
      const small = item(1, { n: 1 });
      const large = item(1, { n: 'x'.repeat(100) });
      clock.advance(20_000);
      channel().print(small);
      clock.advance(PUSH_WINDOW_MS - 20_000);
      channel().print(large);

      expect(logged).toEqual([
        `#1 subscribe topic: first item in 0.8 s, ${first.length} B`,
        `#1 subscribe topic: 2 pushes, ${small.length + large.length} B in 60.0 s, largest ${large.length} B`,
      ]);
    });

    it('says which requests had no end when the channel ended', async () => {
      const { clock, server, channel, logged, answer } = setup();
      await answer();
      logged.length = 0;

      server.request({ topic: { id: 't' } }).catch(() => {});
      await settle();
      clock.advance(3_000);
      channel().exit(1);
      await settle();

      expect(logged[0]).toBe('#1 topic 3.0 s, 0 B, no end: the channel ended');
    });

    it('puts the server’s stderr in the Log, up to a limit for each channel', async () => {
      const { channel, logged, answer } = setup();
      await answer();
      logged.length = 0;

      channel().printError(Array.from({ length: STDERR_LOG_LINES + 5 }, (_, at) => `line ${at}`).join('\n') + '\n');

      expect(logged).toHaveLength(STDERR_LOG_LINES + 1);
      expect(logged[0]).toBe('stderr: line 0');
      expect(logged.at(-1)).toBe('stderr: the next lines are not logged');
    });
  });

  describe('liveness', () => {
    it('pings after 15 s with nothing sent, and not before', async () => {
      const { clock, channel, answer } = setup();
      await answer();

      clock.advance(PING_AFTER_MS - 1);
      expect(requests(channel())).toEqual([]);
      clock.advance(1);

      expect(requests(channel())).toEqual([JSON.parse(line(FIRST, 3))]);
    });

    it('waits 15 s again after each frame it sends', async () => {
      const { clock, server, channel, answer } = setup();
      await answer();

      clock.advance(10_000);
      void server.request({ snapshot: {} }).catch(() => {});
      await settle();
      clock.advance(10_000);

      expect(requests(channel())).toHaveLength(1);
      clock.advance(5_000);
      expect(requests(channel()).at(-1)).toMatchObject({ request: { ping: {} } });
    });

    it('gives a request no timeout of its own', async () => {
      const { clock, server, answer } = setup();
      await answer();

      let ended = false;
      void server.request({ snapshot: {} }).finally(() => {
        ended = true;
      });
      clock.advance(10 * 60_000);
      await settle();

      expect(ended).toBe(false);
    });
  });

  describe('stops', () => {
    it('starts again when the server stops while the Connection lives', async () => {
      const { server, channels, channel, answer } = setup();
      await answer();

      channel().exit(1);
      await answer();

      expect(channels).toHaveLength(2);
      expect(server.state()).toMatchObject({ kind: 'live' });
    });

    it('is Sessions only after 3 stops within 60 s, quoting the last stderr line', async () => {
      const { server, clock, channels, channel, answer } = setup();
      for (let stop = 1; stop <= 3; stop += 1) {
        await answer();
        channel().printError(`muxify server: crash ${stop}\n`);
        channel().exit(1);
        clock.advance(10_000);
        await settle();
      }

      expect(server.state()).toEqual({
        kind: 'sessions-only',
        reason: 'the Host Server stopped 3 times in a minute (muxify server: crash 3)',
      });
      expect(channels).toHaveLength(3);
      await expect(server.request({ ping: {} })).rejects.toMatchObject({ code: 'unavailable' });
    });

    it('keeps starting when the stops are more than a minute apart', async () => {
      const { server, clock, channel, answer } = setup();
      for (let stop = 1; stop <= 3; stop += 1) {
        await answer();
        channel().exit(1);
        clock.advance(31_000);
        await settle();
      }
      await answer();

      expect(server.state()).toMatchObject({ kind: 'live' });
    });

    it('does not start again when its Connection is gone', async () => {
      const { server, state, channels, channel, answer } = setup();
      await answer();

      state.connected = false;
      channel().exit();
      await settle();

      expect(channels).toHaveLength(1);
      server.close();
      expect(server.state()).toEqual({ kind: 'closed' });
    });

    it('closes the channel and fails waiting requests when the Connection closes', async () => {
      const { server, channel, answer } = setup();
      await answer();

      const asked = server.request({ snapshot: {} });
      await settle();
      server.close();

      await expect(asked).rejects.toMatchObject({ code: 'unavailable' });
      expect(channel().closed).toBe(true);
    });
  });

  describe('the install', () => {
    const updated: HostCliInstall = { kind: 'updated', line: 'updated: muxify 7593671 1794697369' } as HostCliInstall;

    it('restarts on the new binary after an install `updated`: shutdown, forget, start', async () => {
      const { server, state, channels, channel, answer } = setup();
      await answer(FIRST_SERVER_HELLO.replace('"capabilities":[]', `"capabilities":${JSON.stringify(PHONE_CAPABILITIES)}`));

      const old = channel();
      state.path = '/Users/me/.local/bin/muxify';
      server.installAnswered(updated);
      await settle();

      expect(requests(old)).toEqual([JSON.parse(line(FIRST, 4, 1))]);
      expect(state.forgotten).toBe(1);
      expect(channels).toHaveLength(2);
      expect(channel().command).toBe("'/Users/me/.local/bin/muxify' server");

      old.print(line(FIRST, 6, 1));
      await settle();
      expect(old.closed).toBe(true);
      await answer(SERVER_HELLO);
      expect(server.state()).toMatchObject({ kind: 'live', build: 'muxify 1a2b3c4 1763100000' });
    });

    it('starts again after an update that follows a too-old server', async () => {
      const { server, channels, answer } = setup();
      await answer(FIRST_SERVER_HELLO);
      expect(server.state()).toMatchObject({ kind: 'sessions-only' });

      server.installAnswered(updated);
      await answer();

      expect(channels).toHaveLength(2);
      expect(server.state()).toMatchObject({ kind: 'live' });
    });

    it('waits for the install when the Host has no muxify, then starts on it', async () => {
      const { server, state, channels, answer } = setup({ path: null });
      await settle();

      expect(server.state()).toEqual({ kind: 'installing' });
      expect(channels).toHaveLength(0);

      state.path = '/Users/me/.local/bin/muxify';
      server.installAnswered({ kind: 'installed', line: 'installed: muxify 7593671 1794697369' } as HostCliInstall);
      await answer();

      expect(server.state()).toMatchObject({ kind: 'live' });
    });

    it('is Sessions only when the install fails on a Host with no muxify', async () => {
      const { server, logged } = setup({ path: null });
      await settle();

      server.installAnswered({ kind: 'failed', line: 'failed: no curl on the Host' } as HostCliInstall);

      expect(server.state()).toEqual({
        kind: 'sessions-only',
        reason: 'the Host CLI could not be installed (failed: no curl on the Host)',
      });
      expect(logged).toEqual(['Sessions only: the Host CLI could not be installed (failed: no curl on the Host)']);
    });

    it('stays live on an install `current`', async () => {
      const { server, channels, answer } = setup();
      await answer();

      server.installAnswered({ kind: 'current', line: 'current: muxify 7593671 1794697369' } as HostCliInstall);
      await settle();

      expect(channels).toHaveLength(1);
      expect(server.state()).toMatchObject({ kind: 'live' });
    });
  });
});
