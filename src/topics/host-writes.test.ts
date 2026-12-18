import { fakeHostServer, offeredSession, refused, snapshotPush, topicPush, type SentWrite } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';
import type { Host } from '@/storage/records';

import { closeTopic, sendCardOrder, type CardOrder } from './act-on-card';
import type { BoardCard } from './board-card';
import type { BoardSessionId, SessionId, TopicId } from './environment';
import {
  addSession,
  addSessionCommand,
  changeTopic,
  createTopic,
  newSession,
  newWindowIn,
  pushedListing,
  pushedTopic,
  wakeBoardSession,
} from './host-writes';
import { newRequestId } from './request';
import { parseSortKey } from './sort-key';

let mockServer = fakeHostServer();
const mockExecs: string[] = [];
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({
    onServer: mockServer.onServer,
    read: (_host: unknown, run: Function) => run({
      exec: async (command: string) => {
        mockExecs.push(command);
        return { stdout: '/Users/me\n', stderr: '', exitCode: 0 };
      },
    }),
  }),
}));

const HOST: Host = { id: 'h1', displayName: 'Mac', address: '10.0.0.1', port: 22, identityId: 'i1' };
const TOPIC = 't1' as TopicId;

beforeEach(() => {
  mockServer = fakeHostServer();
  mockExecs.length = 0;
});

/** The one write the Host Server got: its command, and the Topic it targets. */
function sent() {
  const writes = mockServer.writes();
  expect(writes).toHaveLength(1);
  return { command: writes[0]!.command, target: writes[0]!.target };
}

describe('the writes of the sheets', () => {
  it('New Topic sends `create` with the title alone, and answers the new Topic', async () => {
    mockServer.answer = () => ({ changed: { created: true, topic_id: 'made' } });
    const request = newRequestId();

    await expect(createTopic(HOST, 'Fix login', request)).resolves.toEqual({ kind: 'created', topic: 'made' });
    expect(mockServer.writes()).toEqual([{ version: 2, command: { create: { title: 'Fix login' } }, request }]);
  });

  it.each([
    [{ field: 'title' as const, title: 'Fix the login' }, { rename: { title: 'Fix the login' } }],
    [{ field: 'note' as const, note: 'Bisect it' }, { note: { text: 'Bisect it' } }],
    [{ field: 'note' as const, note: null }, { note: {} }],
  ])('Edit Topic sends %j as %j, on the Topic', async (change, command) => {
    await expect(changeTopic(HOST, TOPIC, change, newRequestId())).resolves.toEqual({ kind: 'changed' });
    expect(sent()).toEqual({ command, target: { topic: { id: 't1' } } });
  });

  it('Add a Session sends `add_session` in the checkout of its row, and answers the Session', async () => {
    mockServer.answer = () => ({ changed: { session_name: 'api/fix-login' } });

    const made = await addSession(
      HOST, TOPIC, { directory: '/work/api', worktree: { path: '/work/api' }, name: 'api' }, { chosenName: 'api+2' }, newRequestId(),
    );

    expect(made).toEqual({ kind: 'added', session: 'api/fix-login' });
    expect(sent()).toEqual({
      command: { add_session: { directory: '/work/api', working_copy: { worktree: { path: '/work/api' } }, name: 'api', chosen_name: 'api+2' } },
      target: { topic: { id: 't1' } },
    });
  });

  it('Add a Session from a Worktree sends a new Worktree from the row’s checkout, with no exact name', () => {
    expect(addSessionCommand({ directory: '/work/api-fix', worktree: { path: '/work/api-fix' }, name: 'api-fix' }, { newWorktree: true }))
      .toEqual({ add_session: { directory: '/work/api-fix', working_copy: { new_worktree: { from: '/work/api-fix' } }, name: 'api-fix' } });
    expect(addSessionCommand({ directory: '/work/notes', worktree: null }, { newWorktree: true }))
      .toEqual({ error: 'A new Worktree needs a git repository, and /work/notes is not one.' });
  });

  it('makes a folder that starts with ~ the Host’s home, which the Host Server needs', async () => {
    mockServer.answer = () => ({ changed: { session_name: 'notes' } });

    await addSession(HOST, TOPIC, { directory: '~/notes', worktree: null }, {}, newRequestId());

    expect(mockExecs).toEqual(['printf %s "$HOME"']);
    expect(sent().command).toEqual({ add_session: { directory: '/Users/me/notes', working_copy: { directory: {} } } });
  });

  it('New Window in… sends `new_window` with the folder, on the Topic, and makes `~` the Host’s home', async () => {
    mockServer.answer = () => ({ changed: { session_name: 'api/fix', window: '@7', pane: '%9' } });
    await expect(newWindowIn(HOST, TOPIC, '/work/api', newRequestId())).resolves.toEqual({ kind: 'opened', session: 'api/fix', window: '@7' });
    expect(sent()).toEqual({ command: { new_window: { directory: '/work/api' } }, target: { topic: { id: 't1' } } });

    mockServer = fakeHostServer();
    mockServer.answer = () => ({ changed: { session_name: 'api/fix' } });
    await expect(newWindowIn(HOST, TOPIC, '~', newRequestId())).resolves.toEqual({ kind: 'opened', session: 'api/fix', window: null });
    expect(mockExecs).toEqual(['printf %s "$HOME"']);
    expect(sent().command).toEqual({ new_window: { directory: '/Users/me' } });
  });

  it('a Go to pick sends `new_session` with no Topic', async () => {
    mockServer.answer = () => ({ changed: { session_name: 'web+2' } });

    await expect(newSession(HOST, '/work/web', 'web', newRequestId())).resolves.toEqual({ kind: 'added', session: 'web+2' });
    expect(sent()).toEqual({ command: { new_session: { directory: '/work/web', name: 'web' } }, target: undefined });
    expect(mockExecs).toEqual([]);
  });
});

describe('the orders of a Topic card', () => {
  const CARD = { kind: 'topic', id: TOPIC } as const;
  const LIVE = '$4' as SessionId;
  it.each<[CardOrder, object]>([
    [{ kind: 'action', action: 'mark-read' }, { mark_read: { change: 'read', scope: 'topic' } }],
    [{ kind: 'action', action: 'mark-unread' }, { mark_read: { change: 'unread', scope: 'topic_mark' } }],
    [{ kind: 'action', action: 'bench' }, { bench_topic: {} }],
    [{ kind: 'action', action: 'unbench' }, { unbench_topic: {} }],
    [{ kind: 'action', action: 'pin' }, { pin: {} }],
    [{ kind: 'action', action: 'unpin' }, { unpin: {} }],
    [
      { kind: 'drop', drop: { side: 'before', anchor: { kind: 'topic', id: 't2' as TopicId } } },
      { move_card: { move: { before: { card: { topic: { ref: { id: 't2' } } } } } } },
    ],
    [
      { kind: 'drop', drop: { side: 'after', anchor: { kind: 'live-session', session: LIVE } } },
      { move_card: { move: { after: { card: { lock: { session: '$4' } } } } } },
    ],
    [{ kind: 'wake', wake: 'reopen' }, { reopen: {} }],
    [{ kind: 'wake', wake: 'start-fresh' }, { start_fresh: {} }],
  ])('%j sends %j on the Topic, and nothing else', async (order, command) => {
    await expect(sendCardOrder(HOST, CARD, order, () => {})).resolves.toEqual({ kind: 'changed' });
    expect(mockServer.requests).toEqual([{ environment: { version: 2, command, target: { topic: { id: 't1' } }, request: expect.any(String) } }]);
  });

  it.each([
    ['settle', 'keep'],
    ['settle-stopping-sessions', 'kill'],
  ] as const)('%s asks the Host which Sessions it offers, then keeps or stops each: %s', async (action, disposition) => {
    const offered = offeredSession({ id: '$1', name: 'api/fix' });
    mockServer.answer = (payload) => ('topic_choices' in payload ? { sessions: [offered] } : { changed: { topic_id: 't1' } });

    await closeTopic(HOST, TOPIC, action, () => {});

    expect(mockServer.requests[0]).toEqual({ topic_choices: { action: 'settle', target: { topic: { id: 't1' } } } });
    expect(mockServer.writes()).toEqual([{
      version: 2,
      command: { settle: { choices: [{ ...offered, disposition, remove_worktree: false }] } },
      target: { topic: { id: 't1' } },
      request: expect.any(String),
    }]);
  });

  it.each([
    ['forget', 'keep'],
    ['forget-stopping-sessions', 'kill'],
  ] as const)('%s asks the Host which Sessions Forget offers, then keeps or stops each, and removes no Worktree: %s', async (action, disposition) => {
    const offered = offeredSession({ id: '$1', name: 'api/fix', disposition: 'keep', worktree: { repository_path: '/r', path: '/w', branch: 'b' } });
    mockServer.answer = (payload) => ('topic_choices' in payload ? { sessions: [offered] } : { changed: { topic_id: 't1' } });

    await expect(closeTopic(HOST, TOPIC, action, () => {})).resolves.toEqual({ kind: 'changed' });

    expect(mockServer.requests[0]).toEqual({ topic_choices: { action: 'forget', target: { topic: { id: 't1' } } } });
    expect(mockServer.writes()).toEqual([{
      version: 2,
      command: { forget: { choices: [{ ...offered, disposition, remove_worktree: false }], worktrees: [] } },
      target: { topic: { id: 't1' } },
      request: expect.any(String),
    }]);
  });

  it('has its own Request id for each tap', async () => {
    await sendCardOrder(HOST, CARD, { kind: 'action', action: 'pin' }, () => {});
    await sendCardOrder(HOST, CARD, { kind: 'action', action: 'pin' }, () => {});

    const [first, second] = mockServer.writes();
    expect(first!.request).not.toBe(second!.request);
  });
});

describe('a put of a card at a sort key', () => {
  const put = (pastLine: boolean): CardOrder => ({ kind: 'put', key: parseSortKey('2V')!, pastLine });
  const DORMANT = { kind: 'dormant-session', id: 's1' as BoardSessionId } as const;

  it('sends put_card with the key, on the card, as the Host Server pins it', async () => {
    await expect(sendCardOrder(HOST, { kind: 'topic', id: TOPIC }, put(false), () => {})).resolves.toEqual({ kind: 'changed' });
    expect(sent()).toEqual({ command: { put_card: { key: '2V' } }, target: { topic: { id: 't1' } } });
  });

  it('sends it on a Board Session by its id', async () => {
    await sendCardOrder(HOST, DORMANT, put(true), () => {});
    expect(sent()).toEqual({ command: { put_card: { key: '2V' } }, target: { board_session: 's1' } });
  });

  describe('when the Host says the card is not on the Board', () => {
    const LIVE = { kind: 'live-session', session: '$1' as SessionId } as const;
    const gone = (kind: string) => { mockServer.answer = () => { throw refused('No such card.', kind); }; };

    it('fails on a first send: the card is not there', async () => {
      gone('source_unavailable');
      await expect(sendCardOrder(HOST, DORMANT, put(true), () => {})).resolves.toMatchObject({ kind: 'failed', failureKind: 'source_unavailable' });
    });

    it.each<[string, BoardCard, string]>([
      ['a Dormant Board Session', DORMANT, 'source_unavailable'],
      ['a live Board Session', LIVE, 'card_hidden'],
    ])('is done on a retry of a put past the line of %s, which the first send took off the Board', async (_name, card, kind) => {
      gone(kind);
      await expect(sendCardOrder(HOST, card, put(true), () => {}, true)).resolves.toEqual({ kind: 'changed' });
    });

    it.each<[string, BoardCard, CardOrder, string]>([
      ['above the line', DORMANT, put(false), 'source_unavailable'],
      ['a Topic', { kind: 'topic', id: TOPIC }, put(true), 'topic_unavailable'],
      ['any other order', DORMANT, { kind: 'action', action: 'pin' }, 'source_unavailable'],
      ['the refusal of the other kind', DORMANT, put(true), 'card_hidden'],
    ])('is still failed on a retry for %s', async (_name, card, order, kind) => {
      gone(kind);
      await expect(sendCardOrder(HOST, card, order, () => {}, true)).resolves.toMatchObject({ kind: 'failed' });
    });

    it('is still failed on a retry for another refusal', async () => {
      mockServer.answer = () => { throw refused('Nope.', 'tag_undefined'); };
      await expect(sendCardOrder(HOST, DORMANT, put(true), () => {}, true)).resolves.toMatchObject({ kind: 'failed' });
    });
  });
});

describe('the orders of a Board Session card, as MuxifyCore pins them', () => {
  /** The `environment` request of each request frame of the `5-board` fixture, by the command it sends. */
  const pinned = protocolFrames('5-board')
    .flatMap((frame) => (frame.kind === 'request' && 'environment' in frame.request ? [frame.request.environment as SentWrite] : []));
  const frameOf = (command: string) => pinned.find((write) => command in write.command)!;
  const DORMANT = { kind: 'dormant-session', id: 's1' as BoardSessionId } as const;

  it.each<[string, BoardCard, CardOrder]>([
    ['reopen', DORMANT, { kind: 'wake', wake: 'reopen' }],
    ['start_fresh', DORMANT, { kind: 'wake', wake: 'start-fresh' }],
    ['pin', { kind: 'dormant-session', id: 's2' as BoardSessionId }, { kind: 'action', action: 'pin' }],
    ['unpin', { kind: 'dormant-session', id: 's3' as BoardSessionId }, { kind: 'action', action: 'unpin' }],
    [
      'move_card',
      { kind: 'dormant-session', id: 's2' as BoardSessionId },
      { kind: 'drop', drop: { side: 'after', anchor: DORMANT } },
    ],
  ])('sends %s on a Dormant one as the fixture has it, with its Request id', async (command, card, order) => {
    await sendCardOrder(HOST, card, order, () => {});

    const { request, ...sentWrite } = mockServer.writes()[0]!;
    expect(sentWrite).toEqual(frameOf(command));
    expect(request).toEqual(expect.any(String));
  });

  it.each<[string, BoardCard, CardOrder, object, object]>([
    ['Mark as Read on a live one, which reads the Agents of its Session', { kind: 'live-session', session: '$6' as SessionId },
      { kind: 'action', action: 'mark-read' }, { mark_read: { change: 'read', scope: 'session' } }, { session: '$6' }],
    ['Mark as Unread on a live one, which makes the Agents of its Session Unread', { kind: 'live-session', session: '$6' as SessionId },
      { kind: 'action', action: 'mark-unread' }, { mark_read: { change: 'unread', scope: 'session' } }, { session: '$6' }],
    ['Bench on a live one', { kind: 'live-session', session: '$6' as SessionId }, { kind: 'action', action: 'bench' },
      { bench_topic: {} }, { session: '$6' }],
    ['Bench on a Dormant one', DORMANT, { kind: 'action', action: 'bench' }, { bench_topic: {} }, { board_session: 's1' }],
    ['a move of a live one after a Dormant one', { kind: 'live-session', session: '$6' as SessionId },
      { kind: 'drop', drop: { side: 'after', anchor: DORMANT } }, { move_card: { move: { after: { card: { board_session: { id: 's1' } } } } } },
      { session: '$6' }],
    ['a move of a Dormant one before a live one', DORMANT,
      { kind: 'drop', drop: { side: 'before', anchor: { kind: 'live-session', session: '$6' as SessionId } } },
      { move_card: { move: { before: { card: { lock: { session: '$6' } } } } } }, { board_session: 's1' }],
  ])('sends %s with the target of the card', async (_name, card, order, command, target) => {
    await sendCardOrder(HOST, card, order, () => {});
    expect(sent()).toEqual({ command, target });
  });

  it('wakes a Dormant one, and answers the Session the Host made, which there is no Topic to read for', async () => {
    const answer = protocolFrames('5-board').find((frame) => frame.kind === 'end' && frame.id === 2)!.end.ok;
    mockServer.answer = () => answer;

    await expect(wakeBoardSession(HOST, 's1' as BoardSessionId, 'reopen', newRequestId())).resolves.toEqual({ kind: 'woke', session: 'notes' });
    expect(sent()).toEqual({ command: { reopen: {} }, target: { board_session: 's1' } });
  });

  it('answers the refusal of a wake with the Host’s reason', async () => {
    mockServer.answer = () => { throw refused('The Board Session s1 is gone.', 'topic_unavailable'); };

    await expect(wakeBoardSession(HOST, 's1' as BoardSessionId, 'start-fresh', newRequestId()))
      .resolves.toEqual({ kind: 'failed', error: 'The Board Session s1 is gone.', failureKind: 'topic_unavailable' });
  });
});

describe('Unbench, as MuxifyCore pins it in the bench-line fixture', () => {
  it('sends unbench_topic on the Topic, as the fixture has it, with its Request id', async () => {
    const pinned = protocolFrames('7-bench-line')
      .flatMap((frame) => (frame.kind === 'request' && 'environment' in frame.request ? [frame.request.environment as SentWrite] : []))
      .find((write) => 'unbench_topic' in write.command)!;

    await sendCardOrder(HOST, { kind: 'topic', id: 't2' as TopicId }, { kind: 'action', action: 'unbench' }, () => {});

    const { request, ...sentWrite } = mockServer.writes()[0]!;
    expect(sentWrite).toEqual(pinned);
    expect(request).toEqual(expect.any(String));
  });
});

describe('Move Bench Line, as MuxifyCore pins it in the bench-line fixture', () => {
  it('sends move_bench_line after the card, as the fixture has it, with no target', async () => {
    const pinned = protocolFrames('7-bench-line')
      .flatMap((frame) => (frame.kind === 'request' && 'environment' in frame.request ? [frame.request.environment as SentWrite] : []))
      .find((write) => 'move_bench_line' in write.command && JSON.stringify(write.command).includes('after'))!;
    const card = { kind: 'topic', id: 't1' as TopicId } as const;

    await sendCardOrder(HOST, card, { kind: 'bench-line' }, () => {});

    const { request, ...sentWrite } = mockServer.writes()[0]!;
    expect(sentWrite).toEqual(pinned);
    expect(request).toEqual(expect.any(String));
  });
});

describe('the checks of an unsure sheet', () => {
  it('read the Listing and the Topic from the Host Server’s first push', async () => {
    mockServer.pushes.snapshot = snapshotPush({ topics: [{ id: 'made', label: 'Fix login' }] });
    mockServer.pushes.topic = topicPush('t1', 'Fix login', [{ id: '$1', name: 'api/fix-login' }]);

    await expect(pushedListing(HOST)).resolves.toMatchObject({ unpinned: { below: [expect.objectContaining({ topic: expect.objectContaining({ id: 'made' }) })] } });
    await expect(pushedTopic(HOST, TOPIC)).resolves.toMatchObject({ label: 'Fix login', sessions: [{ name: 'api/fix-login' }] });
    expect(mockServer.writes()).toEqual([]);
  });

  it('fail with the reason when the Topic is gone', async () => {
    mockServer.pushes.topic = null;

    await expect(pushedTopic(HOST, TOPIC)).rejects.toEqual(new Error('This Topic no longer exists on the Host.'));
  });
});
