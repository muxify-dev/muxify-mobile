import type { LifecyclePhase } from '@/tmux/attach';
import { fakeHostServer, type FakeSubscription } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';

import { parseConversationItem } from '@/chat/conversation';
import { emptyConversation, reduceConversation } from '@/chat/conversation-store';
import { statusBeganAt } from '@/chat/chat-rows';

import { followConversation, type ConversationFeedState } from './conversation-feed';
import { HostServerError } from './host-server';

const WITH: Parameters<ReturnType<typeof fakeHostServer>['become']>[0] = { kind: 'live', build: 'muxify 1', protocol: 2, conversation: true };
const WITHOUT: typeof WITH = { kind: 'live', build: 'muxify 1', protocol: 2 };
const SENTINEL = 'SENTINEL-ENTRY-TEXT';

const frames = protocolFrames('8-conversation');
/** The items of the Pane subscription in the pinned frames, up to its Marker. */
const paneItems = frames.filter((frame) => frame.kind === 'item' && frame.id === 1).slice(0, 7).map((frame) => frame.item);

const entry = (index: number, text = `entry ${index}`) => ({ entry: { index, role: 'assistant', text, turn: 1 } });
const head = (id: string, count: number) => ({ head: { agent: 'claude', approvals: [], count, id, status: null } });
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

function setup(state = WITH) {
  const host = fakeHostServer();
  host.become(state);
  const lifecycle = new Set<(phase: LifecyclePhase) => void>();
  const states: ConversationFeedState[] = [];
  const said: string[] = [];
  const follow = followConversation(
    host.server,
    {
      target: { pane: '%65' }, watch: false,
      lifecycle: (listener) => { lifecycle.add(listener); return () => lifecycle.delete(listener); },
    },
    (next) => states.push(next),
    (line) => said.push(line),
  );
  const phase = (next: LifecyclePhase) => lifecycle.forEach((listener) => listener(next));
  const last = () => states[states.length - 1];
  const held = () => { const s = last(); return s?.kind === 'following' ? s.conversation : null; };
  return { host, states, said, follow, stop: follow.stop, phase, last, held };
}

const payloads = (subscriptions: FakeSubscription[]) => subscriptions.map((each) => each.payload);

describe('followConversation', () => {
  it('plays the pinned frames of the Pane subscription through the store', async () => {
    const { host, held } = setup();
    host.streams.conversation = paneItems;
    host.become({ ...WITH });
    await settle();

    expect(payloads(host.subscriptions)).toEqual([{ pane: '%65', after: null, have: null, watch: false }]);
    expect(held()).toMatchObject({
      id: '3b6a1f52-0c1d-4e8a-9d7e-5a2f4c8b1e90', agent: 'claude', status: 'working', count: 5,
      entries: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3, clipped: 8144 }, { index: 4, threads: [{ id: 'a7c3e9d2b14f' }] }],
      markers: [{ before: 5, kind: 'aborted', at: null }],
    });
  });

  it('uses the Host clock at receipt and replaces a running Turn Span when it ends', async () => {
    const { host, held, states } = setup();
    const receivedAt = Date.parse('2026-12-03T19:27:52.634Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(receivedAt);
    host.streams.conversation = protocolFrames('11-turn-spans').filter((frame) => frame.kind === 'item').map((frame) => frame.item);
    host.become(WITH);
    await settle();
    clock.mockRestore();

    const running = states[1];
    expect(running).toMatchObject({ kind: 'following', conversation: { entries: [], clockOffset: -3_600_000 } });
    if (running?.kind !== 'following') throw new Error('No running Turn Span');
    expect(statusBeganAt(running.conversation, receivedAt + running.conversation.clockOffset)).toBe(Date.parse('2026-12-03T18:27:20.289Z'));
    expect(held()).toMatchObject({
      turns: { 1: { turn: 1, end: 'done', durationMs: 32328 } },
      markers: [{ before: 1, kind: 'compacted', at: '2026-12-03T18:27:52.634Z' }],
    });
  });

  it('subscribes again with the cursor when the server stops and starts on the same Connection, once', async () => {
    const { host, held } = setup();
    host.streams.conversation = [head('c1', 812), entry(810), entry(811)];
    host.become(WITH);
    await settle();
    expect(host.subscriptions).toHaveLength(1);

    host.subscriptions[0]!.end(new HostServerError('unavailable', 'the Host Server stopped'));
    host.become({ kind: 'starting' });
    await settle();
    expect(host.subscriptions).toHaveLength(1);
    host.streams.conversation = [entry(812)];
    host.become(WITH);
    await settle();

    expect(payloads(host.subscriptions)).toEqual([
      { pane: '%65', after: null, have: null, watch: false },
      { pane: '%65', after: 811, have: 'c1', watch: false },
    ]);
    expect(held()!.entries.map((each) => each.index)).toEqual([810, 811, 812]);
  });

  it('subscribes again with the cursor when the Host ends the subscription and the server stays live', async () => {
    const { host } = setup();
    host.streams.conversation = [head('c1', 2), entry(0), entry(1)];
    host.become(WITH);
    await settle();
    host.subscriptions[0]!.end();
    await settle();

    expect(payloads(host.subscriptions)[1]).toEqual({ pane: '%65', after: 1, have: 'c1', watch: false });
  });

  it('does not subscribe again after a subscription that ended with nothing to say', async () => {
    const { host } = setup();
    host.streams.conversation = [];
    host.become(WITH);
    await settle();
    host.subscriptions[0]!.end();
    await settle();

    expect(host.subscriptions).toHaveLength(1);
  });

  it('cancels its call on background and subscribes with the cursor after the return and a ping', async () => {
    const { host, phase } = setup();
    host.streams.conversation = [head('c1', 2), entry(0), entry(1)];
    host.become(WITH);
    await settle();

    phase('background');
    expect(host.subscriptions[0]!.cancelled).toBe(true);
    phase('inactive');
    await settle();
    expect(host.subscriptions).toHaveLength(1);

    host.streams.conversation = [entry(2)];
    phase('active');
    await settle();
    expect(host.requests).toEqual([{ ping: {} }]);
    expect(payloads(host.subscriptions)[1]).toEqual({ pane: '%65', after: 1, have: 'c1', watch: false });
  });

  it('does not subscribe after a return that a second background overtook', async () => {
    const { host, phase } = setup();
    host.streams.conversation = [];
    host.become(WITH);
    await settle();
    phase('background');
    phase('active');
    phase('background');
    await settle();

    expect(host.subscriptions).toHaveLength(1);
  });

  it('sends nothing to a server whose hello has no conversation, and reports no feed', async () => {
    const { host, last, said } = setup(WITHOUT);
    host.streams.conversation = [entry(0)];
    host.become({ ...WITHOUT });
    await settle();

    expect(host.subscriptions).toHaveLength(0);
    expect(host.requests).toEqual([]);
    expect(last()).toEqual({ kind: 'no-feed' });
    expect(said.filter((line) => line.includes('no conversation feed'))).toHaveLength(1);
  });

  it('waits while the server starts, then follows', async () => {
    const { host, states } = setup({ kind: 'starting' });
    host.streams.conversation = [head('c1', 0)];
    expect(states).toEqual([]);
    host.become(WITH);
    await settle();

    expect(states[0]).toMatchObject({ kind: 'following' });
  });

  it('stops at once on its stop call and cancels the call', async () => {
    const { host, stop, states } = setup();
    host.streams.conversation = [];
    host.become(WITH);
    await settle();
    stop();
    host.subscriptions[0]!.push(head('c1', 0));
    host.become(WITH);
    await settle();

    expect(host.subscriptions[0]!.cancelled).toBe(true);
    expect(host.subscriptions).toHaveLength(1);
    expect(states).toEqual([]);
  });

  it('ends with failed on an item it cannot read, naming the field and not the text', async () => {
    const { host, last, said } = setup();
    host.streams.conversation = [{ entry: { index: 0, role: 'assistant', text: SENTINEL, turn: 'one' } }];
    host.become(WITH);
    await settle();

    expect(last()).toEqual({ kind: 'failed', error: 'This phone cannot read the conversation: entry.turn: expected a number' });
    expect(host.subscriptions[0]!.cancelled).toBe(true);
    expect(said.join('\n')).toContain('entry.turn');
  });

  it('skips an item of a kind it does not know', async () => {
    const { host, held } = setup();
    host.streams.conversation = [head('c1', 1), { entry: { index: 0, role: 'thinking', text: 'hm', turn: 1 } }, entry(0)];
    host.become(WITH);
    await settle();

    expect(held()!.entries).toHaveLength(1);
  });

  it('says nothing that holds an Entry text', async () => {
    const { host, phase, said } = setup();
    host.streams.conversation = [head('c1', 1), entry(0, SENTINEL)];
    host.become(WITH);
    await settle();
    phase('background');
    phase('active');
    await settle();

    expect(said.length).toBeGreaterThan(0);
    expect(said.join('\n')).not.toContain(SENTINEL);
  });
});

describe('followConversation, resumed', () => {
  it('asks only for what comes after the Entries it was given, of the id it was given', async () => {
    const host = fakeHostServer();
    host.become(WITH);
    host.streams.conversation = [];
    const held = [head('c1', 3), entry(0), entry(1), entry(2)].map((json) => parseConversationItem(json)!)
      .reduce(reduceConversation, emptyConversation);
    const { stop } = followConversation(
      host.server,
      { target: { pane: '%65' }, watch: true, lifecycle: () => () => {}, resume: held },
      () => {},
    );
    host.become({ ...WITH });
    await settle();
    expect(payloads(host.subscriptions)).toEqual([{ pane: '%65', after: 2, have: 'c1', watch: true }]);
    stop();
  });
});

describe('followConversation, older Entries', () => {
  it('puts a page of older Entries in front of the held ones, with no copy and no gap', async () => {
    const { host, follow, held, said } = setup();
    host.streams.conversation = [head('c1', 800), ...Array.from({ length: 200 }, (_, i) => entry(600 + i))];
    host.become(WITH);
    await settle();

    const page = Array.from({ length: 200 }, (_, i) => parseConversationItem(entry(400 + i, SENTINEL))!).flatMap((item) => (item.kind === 'entry' ? [item.entry] : []));
    follow.addOlder('c1', { entries: [...page, ...page.slice(190)], turns: [] });
    expect(held()!.entries.map((each) => each.index)).toEqual(Array.from({ length: 400 }, (_, i) => 400 + i));
    expect(said).toContain('200 older Entries from 400');
    expect(said.join('\n')).not.toContain(SENTINEL);
  });

  /** A message the Host cut at 4 KiB: its first 4,096 bytes, with its whole size. */
  const cut = (index: number, role: string, whole: string) => ({ entry: { index, role, text: whole.slice(0, 4096), clipped: Buffer.byteLength(whole), turn: 1 } });
  const answer = (index: number, role: string, text: string) => ({ entries: [{ index, role, text, turn: 1 }] });

  it('reads a cut user or Agent message whole, so a 5 KB answer shows whole and a tool result stays cut', async () => {
    const { host, held, said } = setup();
    const reply = `${SENTINEL} ${'This adds one step. '.repeat(250)}the end`;
    const prompt = `${'Look at this. '.repeat(320)}done`;
    host.streams.conversation = [
      head('c1', 4), cut(0, 'user', prompt), cut(1, 'assistant', reply),
      { entry: { index: 2, role: 'tool_result', text: 'FAIL', clipped: 8144, turn: 1 } },
      { entry: { index: 3, role: 'assistant', text: 'a paste', clipped: 400_000, turn: 1 } },
    ];
    host.on.conversation_entries = (asked) => {
      const { index } = asked as { index: number };
      return index === 1 ? answer(1, 'assistant', reply) : answer(0, 'user', prompt);
    };
    host.become(WITH);
    await settle();

    expect(host.requests).toHaveLength(2);
    expect(host.requests).toEqual(expect.arrayContaining([
      { conversation_entries: { conversation: 'c1', index: 0, whole: true } },
      { conversation_entries: { conversation: 'c1', index: 1, whole: true } },
    ]));
    expect(held()!.entries.map((each) => [each.index, each.text.length, each.clipped])).toEqual([
      [0, prompt.length, null], [1, reply.length, null], [2, 4, 8144], [3, 7, 400_000],
    ]);
    expect(said.join('\n')).not.toContain(SENTINEL);
  });

  it('keeps the cut text when the whole read fails, and reads it again in the next subscription', async () => {
    const { host, held, said } = setup();
    const reply = 'x'.repeat(5000);
    host.streams.conversation = [head('c1', 1), cut(0, 'assistant', reply)];
    host.on.conversation_entries = () => { throw new HostServerError('failed', 'the Transcript is gone'); };
    host.become(WITH);
    await settle();
    expect(held()!.entries[0]).toMatchObject({ text: reply.slice(0, 4096), clipped: 5000 });
    expect(said).toContain('no whole text of Entry 0: failed — the Transcript is gone');
    expect(host.requests).toHaveLength(1);

    host.on.conversation_entries = () => answer(0, 'assistant', reply);
    host.subscriptions[0]!.end();
    await settle();
    expect(held()!.entries[0]).toMatchObject({ text: reply, clipped: null });
  });

  it('asks once for a message that the whole read still sends cut', async () => {
    const { host, held } = setup();
    host.streams.conversation = [head('c1', 1), cut(0, 'assistant', 'z'.repeat(5000))];
    host.on.conversation_entries = () => ({ entries: [{ index: 0, role: 'assistant', text: 'z'.repeat(4096), clipped: 5000, turn: 1 }] });
    host.become(WITH);
    await settle();
    expect(host.requests).toHaveLength(1);
    expect(held()!.entries[0]!.clipped).toBe(5000);
  });

  it('drops a whole read that a /clear overtook', async () => {
    const { host, held } = setup();
    let finish: (value: unknown) => void = () => {};
    host.streams.conversation = [head('c1', 1), cut(0, 'assistant', 'y'.repeat(5000))];
    host.on.conversation_entries = () => new Promise((resolve) => { finish = resolve; });
    host.become(WITH);
    await settle();
    host.subscriptions[0]!.push(head('c2', 1));
    host.subscriptions[0]!.push(entry(0, 'after the clear'));
    finish(answer(0, 'assistant', 'y'.repeat(5000)));
    await settle();
    expect(held()!.entries.map((each) => each.text)).toEqual(['after the clear']);
  });

  it('drops a page of another conversation: the answer came after a /clear', async () => {
    const { host, follow, held, states } = setup();
    host.streams.conversation = [head('c2', 1), entry(0)];
    host.become(WITH);
    await settle();
    const before = states.length;
    follow.addOlder('c1', { entries: [{ index: 0, at: null, role: 'assistant', tool: null, text: 'old', call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null }], turns: [] });
    expect(states).toHaveLength(before);
    expect(held()!.entries.map((each) => each.text)).toEqual(['entry 0']);
  });

  it('drops the held Entries when the Transcript grew more than a page past them, so no gap stays between them', async () => {
    const host = fakeHostServer();
    host.become(WITH);
    const resume = [head('c1', 3), entry(0), entry(1), entry(2)].map((json) => parseConversationItem(json)!)
      .reduce(reduceConversation, emptyConversation);
    const states: ConversationFeedState[] = [];
    host.streams.conversation = [head('c1', 1000), ...Array.from({ length: 200 }, (_, i) => entry(800 + i))];
    const { stop } = followConversation(
      host.server,
      { target: { pane: '%65' }, watch: false, lifecycle: () => () => {}, resume },
      (next) => states.push(next),
    );
    host.become({ ...WITH });
    await settle();
    const last = states[states.length - 1];
    expect(last?.kind === 'following' ? last.conversation.entries.map((each) => each.index) : null)
      .toEqual(Array.from({ length: 200 }, (_, i) => 800 + i));
    stop();
  });

  it('keeps the held Entries when what came since fits in one page', async () => {
    const host = fakeHostServer();
    host.become(WITH);
    const resume = [head('c1', 3), entry(0), entry(1), entry(2)].map((json) => parseConversationItem(json)!)
      .reduce(reduceConversation, emptyConversation);
    const states: ConversationFeedState[] = [];
    host.streams.conversation = [head('c1', 5), entry(3), entry(4)];
    const { stop } = followConversation(
      host.server,
      { target: { pane: '%65' }, watch: false, lifecycle: () => () => {}, resume },
      (next) => states.push(next),
    );
    host.become({ ...WITH });
    await settle();
    const last = states[states.length - 1];
    expect(last?.kind === 'following' ? last.conversation.entries.map((each) => each.index) : null).toEqual([0, 1, 2, 3, 4]);
    stop();
  });

  it('follows a thread by its id, in place of a Pane', async () => {
    const host = fakeHostServer();
    host.become(WITH);
    host.streams.conversation = [];
    const { stop } = followConversation(
      host.server,
      { target: { thread: { id: 'a7c3', kind: 'claude', parent: 'c1' } }, watch: false, lifecycle: () => () => {} },
      () => {},
    );
    host.become({ ...WITH });
    await settle();
    expect(payloads(host.subscriptions)).toEqual([{ thread: { id: 'a7c3', kind: 'claude', parent: 'c1' }, after: null, have: null, watch: false }]);
    stop();
  });
});
