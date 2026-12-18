import benchLine from './__fixtures__/environment-bench-line.json';
import list from './__fixtures__/environment-flat-list.json';
import { protocolFrames } from '@/test-support/protocol-frames';

import { boardCards, encodeEnvironment, HostCliTooOld, paneAgentIn, parseEnvironment, sortKeyed, windowIdsHad, type Card, type EnvironmentSnapshot } from './environment';

/** Every Topic card of a snapshot, in the order the phone draws them. */
function topicLabels(cards: Card[]): string[] {
  return cards.flatMap((card) => (card.kind === 'topic' ? [card.topic.label] : []));
}

describe('parsing what `environment show --json` said on the Mac', () => {
  it('keeps the bench_line form: the cards above the line, the cards below it', () => {
    const snapshot = parseEnvironment(benchLine);

    expect(snapshot).not.toHaveProperty('tags');
    expect(snapshot.sessions).toHaveLength(20);
    expect(snapshot.no_topic).toHaveLength(9);
    expect(topicLabels(snapshot.pinned)).toEqual(['Chief of Staff']);

    const { above, below } = snapshot.unpinned;
    expect(topicLabels(above)).toEqual([
      'Muxify Mobile: How do we make it work with topics also?',
      'GS: Try a verification skill in poteto-mode',
      'Software Zavod: proposal overview',
    ]);
    expect(below).toHaveLength(18);
    expect(below.filter((card) => card.kind === 'topic' && card.topic.state === 'dormant')).toHaveLength(12);
    expect(topicLabels(below)[0]).toBe('Membr: Chat statuses');
  });

  it('takes the in_play form of a Host CLI from before the Bench line as one that needs the update', () => {
    const inPlay = { ...benchLine, unpinned: { kind: 'in_play', limit: 3, places: [], guests: [], bench: [] } };
    expect(() => parseEnvironment(inPlay)).toThrow(HostCliTooOld);
  });

  it('takes the flat list of an older desktop Muxify as a Host CLI that needs the update', () => {
    expect(() => parseEnvironment(list)).toThrow(HostCliTooOld);
  });

  it('reads a Topic card with its Note, Sessions and mark', () => {
    const snapshot = parseEnvironment(benchLine);

    expect(snapshot.unpinned.above[0]).toEqual({
      kind: 'topic',
      mark: 'done',
      sessions: ['$45'],
      topic: {
        id: '498a023e-ff45-4724-b23a-1525fbc40408',
        label: 'Muxify Mobile: How do we make it work with topics also?',
        note: null,
        state: 'live',
      },
    });
  });
});

/** The smallest answer the phone accepts, to put one odd card or value into. */
function snapshotWith(overrides: Record<string, unknown>): unknown {
  return {
    tags: [],
    sessions: [],
    pinned: [],
    unpinned: { kind: 'bench_line', above: [], below: [] },
    no_topic: [],
    ...overrides,
  };
}

const aboveOf = (above: unknown[]) => ({ kind: 'bench_line', above, below: [] });

const topicCard = (topic: Record<string, unknown>, mark: unknown = null) => ({
  kind: 'topic',
  mark,
  sessions: [],
  topic: { id: 't1', label: 'A Topic', note: null, tags: [], state: 'live', ...topic },
});

function onlyCard(snapshot: EnvironmentSnapshot): Card {
  const [card] = snapshot.unpinned.above;
  if (!card) throw new Error('expected a card');
  return card;
}

describe('what a newer desktop Muxify may send', () => {
  it('turns a card kind it does not know into a plain card, and keeps its position', () => {
    const snapshot = parseEnvironment(
      snapshotWith({
        unpinned: aboveOf([{ kind: 'folder', mark: 'blocked', sessions: ['$1', '$2'] }, topicCard({})]),
      }),
    );

    expect(snapshot.unpinned.above).toHaveLength(2);
    expect(snapshot.unpinned.above[0]).toEqual({
      kind: 'unknown',
      sourceKind: 'folder',
      mark: 'blocked',
      sessions: ['$1', '$2'],
    });
    expect(snapshot.unpinned.above[1]?.kind).toBe('topic');
  });

  it('turns a mark it does not know into no mark', () => {
    const snapshot = parseEnvironment(
      snapshotWith({ unpinned: aboveOf([topicCard({}, 'sparkling')]) }),
    );

    expect(onlyCard(snapshot)).toMatchObject({ kind: 'topic', mark: null });
  });

  it('turns a Topic state it does not know into live, so no card claims "No live Sessions"', () => {
    const snapshot = parseEnvironment(
      snapshotWith({ unpinned: aboveOf([topicCard({ state: 'settled' })]) }),
    );

    expect(onlyCard(snapshot)).toMatchObject({ topic: { state: 'live' } });
  });

  it('keeps an Empty Topic and a live Board Session', () => {
    const snapshot = parseEnvironment(
      snapshotWith({
        unpinned: aboveOf([topicCard({ state: 'empty' }), { kind: 'session', mark: 'unread', sessions: ['$3'] }]),
      }),
    );

    expect(snapshot.unpinned.above[0]).toMatchObject({ topic: { state: 'empty' } });
    expect(snapshot.unpinned.above[1]).toEqual({ kind: 'session', mark: 'unread', sessions: ['$3'] });
  });
});

describe('parsing the snapshot of the board fixture, which MuxifyCore pins', () => {
  const item = protocolFrames('7-bench-line').find((frame) => frame.kind === 'item' && 'pinned' in frame.item)!.item;

  it('keeps a Topic above the Bench line and a Topic below it', () => {
    const { above, below } = parseEnvironment(item).unpinned;

    expect(topicLabels(above)).toEqual(['Ship']);
    expect(topicLabels(below)).toEqual(['Fix']);
  });

  it('fails with the path of a Dormant card with no name', () => {
    const broken = { ...item, unpinned: { ...item.unpinned, below: [{ id: 's1', kind: 'dormant_session', sessions: [] }] } };
    expect(() => parseEnvironment(broken)).toThrow('unpinned.below[0].name');
  });

  it('keeps a live and a Dormant Board Session among the Pinned cards and above the Bench line', () => {
    const board = protocolFrames('5-board').find((frame) => frame.kind === 'item' && 'pinned' in frame.item)!.item;
    const withLine = { ...board, unpinned: { kind: 'bench_line', above: [...board.unpinned.places, ...board.unpinned.guests], below: board.unpinned.bench } };
    const snapshot = parseEnvironment(withLine);

    expect(snapshot.pinned).toEqual([
      { kind: 'session', mark: null, sessions: ['$6'] },
      { kind: 'dormant_session', id: 's4', name: 'logs' },
    ]);
    expect(snapshot.unpinned.above).toEqual([
      { kind: 'dormant_session', id: 's2', name: 'scratch' },
      { kind: 'dormant_session', id: 's1', name: 'notes' },
    ]);
  });
});

describe('parsing the snapshot of the sort-keys fixture, which MuxifyCore pins', () => {
  const frames = protocolFrames('19-sort-keys');
  const items = frames.filter((frame) => frame.kind === 'item' && 'pinned' in frame.item).map((frame) => frame.item);

  it('reads the key of each card and of the Bench line', () => {
    const snapshot = parseEnvironment(items[0]);

    expect(snapshot.pinned.map((card) => card.sortKey)).toEqual(['1']);
    expect(snapshot.unpinned.above.map((card) => card.sortKey)).toEqual(['3k']);
    expect(snapshot.unpinned.below.map((card) => card.sortKey)).toEqual(['5m']);
    expect(snapshot.unpinned.lineKey).toBe('4');
    expect(sortKeyed(snapshot)).toBe(true);
  });

  it('reads the frame of a Host that sends no key as a Host with no keys', () => {
    const snapshot = parseEnvironment(items[1]);

    expect(snapshot.unpinned.lineKey).toBeUndefined();
    expect(boardCards(snapshot).every((card) => card.sortKey === undefined)).toBe(true);
    expect(sortKeyed(snapshot)).toBe(false);
  });

  it('keeps the keys through the saved layout', () => {
    const snapshot = parseEnvironment(items[0]);
    expect(parseEnvironment(encodeEnvironment(snapshot))).toEqual(snapshot);
  });

  it('counts a Host as unkeyed when one card has no key, and a key that is not a key as none', () => {
    const [pinned] = items[0].pinned;
    const missing = { ...items[0], pinned: [pinned, { ...pinned, sort_key: '30' }] };
    expect(sortKeyed(parseEnvironment(missing))).toBe(false);
    expect(sortKeyed(parseEnvironment({ ...items[0], pinned: [], unpinned: { ...items[0].unpinned, above: [], below: [] } }))).toBe(false);
  });
});

describe('a shape it cannot use', () => {
  it.each([
    ['not an object', 'nope', 'environment: expected an object'],
    ['no sessions array', snapshotWith({ sessions: undefined }), 'sessions: expected an array'],
    [
      'a Topic card with no Topic',
      snapshotWith({ pinned: [{ kind: 'topic', mark: null, sessions: [] }] }),
      'pinned[0].topic: expected an object',
    ],
    [
      'an unpinned form it does not know',
      snapshotWith({ unpinned: { kind: 'carousel' } }),
      'unpinned.kind',
    ],
  ])('fails with the path of the problem: %s', (_name, json, message) => {
    expect(() => parseEnvironment(json)).toThrow(message);
  });
});

it('keeps optional Window seeds and tolerates new marks', () => {
  const original = parseEnvironment(benchLine);
  expect(original.sessions[0].windows).toBeNull();
  const input = JSON.parse(JSON.stringify(benchLine));
  input.sessions[0].windows = [
    { id: '@8', index: 2, name: 'editor', active: true, mark: 'working' },
    { id: '@9', index: 4, name: 'logs', active: false, mark: 'future-mark' },
  ];
  expect(parseEnvironment(input).sessions[0].windows).toEqual([
    { id: '@8', index: 2, name: 'editor', active: true, mark: 'working', browserTabs: { kind: 'unknown' }, agents: null },
    { id: '@9', index: 4, name: 'logs', active: false, mark: null, browserTabs: { kind: 'unknown' }, agents: null },
  ]);
  input.sessions[0].windows = [];
  expect(parseEnvironment(input).sessions[0].windows).toEqual([]);
  input.sessions[0].windows = [{ id: '@8', index: 2, name: 'editor', active: 'yes', mark: null }];
  expect(() => parseEnvironment(input)).toThrow('sessions[0].windows[0].active');
});

it('keeps each Window\'s pushed Tabs, and tells no Tabs from a Host CLI that does not push them', () => {
  const input = JSON.parse(JSON.stringify(benchLine));
  const tab = { url: 'https://github.com/', title: 'GitHub', active: true };
  input.sessions[0].windows = [
    { id: '@8', index: 2, name: 'editor', active: true, mark: null, browser_tabs: [tab] },
    { id: '@9', index: 4, name: 'logs', active: false, mark: null, browser_tabs: [] },
    { id: '@10', index: 5, name: 'old', active: false, mark: null },
  ];

  expect(parseEnvironment(input).sessions[0].windows?.map((window) => window.browserTabs)).toEqual([
    { kind: 'pushed', tabs: [tab] }, { kind: 'pushed', tabs: [] }, { kind: 'unknown' },
  ]);
  // A bad key costs its Window's Tabs, and not the Listing.
  input.sessions[0].windows[2].browser_tabs = {};
  expect(parseEnvironment(input).sessions[0].windows?.[2].browserTabs).toEqual({ kind: 'unknown' });
});

describe('what the Host CLI says past the Topics', () => {
  it('has no sidebar from a Host CLI that does not say', () => {
    expect(parseEnvironment(snapshotWith({})).sidebar).toBeNull();
  });

  it('takes no capabilities from the snapshot: they come from the Host Server hello', () => {
    expect(parseEnvironment(snapshotWith({ capabilities: ['request'] }))).not.toHaveProperty('capabilities');
  });

  it('reads which views the Config shows in the Sidebar', () => {
    expect(parseEnvironment(snapshotWith({ sidebar: { topics: true, sessions: false } })).sidebar)
      .toEqual({ topics: true, sessions: false });
  });

  it.each([
    [{ topics: 'yes', sessions: true }, 'sidebar.topics'],
    [{ topics: true }, 'sidebar.sessions'],
    [null, 'sidebar: expected an object'],
  ])('refuses a sidebar it cannot read, with the path', (sidebar, path) => {
    expect(() => parseEnvironment(snapshotWith({ sidebar }))).toThrow(path);
  });
});

describe('the Windows a snapshot has', () => {
  const window = (id: string) => ({ id, index: 1, name: 'w', active: false, mark: null, browserTabs: { kind: 'unknown' as const } });
  const session = (name: string, windows: ReturnType<typeof window>[] | null) =>
    ({ id: 's-' + name, name, activity: 0, mark: null, topic: null, windows });
  const snapshot = (sessions: ReturnType<typeof session>[]) => ({ sessions }) as unknown as EnvironmentSnapshot;

  it('names every Window of every live Session', () => {
    expect(windowIdsHad(snapshot([session('a', [window('@1'), window('@2')]), session('b', [window('@3')])]))).toEqual(new Set(['@1', '@2', '@3']));
    expect(windowIdsHad(snapshot([]))).toEqual(new Set());
  });

  it('cannot say when one live Session lists no Windows', () => {
    expect(windowIdsHad(snapshot([session('a', [window('@1')]), session('b', null)]))).toBeNull();
  });
});

/** A snapshot with one Session that has one Window per `agents` value; `undefined` leaves the key out, as an older Host does. */
function withWindows(...agents: unknown[]): unknown {
  return snapshotWith({
    sessions: [{
      id: '$1', name: 'main', activity: 0, topic: null,
      windows: agents.map((list, i) => ({
        id: `@${i}`, index: i, name: 'w', active: i === 0, mark: null, browser_tabs: [], ...(list === undefined ? {} : { agents: list }),
      })),
    }],
  });
}

const claude = { pane: '%65', kind: 'claude', phase: 'starting', conversation: null, since: 1765100000 };
const codex = { pane: '%70', kind: 'codex', phase: 'running', conversation: null, since: null };

describe('the Agents of a Window', () => {
  it('reads each Pane\'s Agent with its phase, conversation and since', () => {
    const snapshot = parseEnvironment(withWindows([claude, { ...claude, pane: '%66', phase: 'running', conversation: 'c-1' }], []));
    expect(snapshot.sessions[0]?.windows?.map((window) => window.agents)).toEqual([
      [
        { pane: '%65', kind: 'claude', phase: 'starting', conversation: null, since: 1765100000 },
        { pane: '%66', kind: 'claude', phase: 'running', conversation: 'c-1', since: 1765100000 },
      ],
      [],
    ]);
  });

  it('reads a Window of an older Host, with no key, as one that says nothing about Agents', () => {
    expect(parseEnvironment(withWindows(undefined)).sessions[0]?.windows?.[0]?.agents).toBeNull();
  });

  it('skips an item with a phase that a newer Host knows and this phone does not', () => {
    expect(parseEnvironment(withWindows([{ ...claude, phase: 'dozing' }, codex])).sessions[0]?.windows?.[0]?.agents).toEqual([codex]);
  });

  it('keeps a Codex that runs with no conversation and no since', () => {
    expect(parseEnvironment(withWindows([codex])).sessions[0]?.windows?.[0]?.agents).toEqual([codex]);
  });

  it.each([
    ['a phase that is not text', { ...claude, phase: 7 }, 'phase'],
    ['no Pane', { ...claude, pane: undefined }, 'pane'],
    ['a kind that is not text', { ...claude, kind: 7 }, 'kind'],
    ['a conversation that is not text', { ...claude, conversation: 7 }, 'conversation'],
    ['a since that is not a number', { ...claude, since: '1765100000' }, 'since'],
    ['a since that is missing', { ...claude, since: undefined }, 'since'],
    ['an item that is not an object', 'claude', 'agents[0]'],
  ])('rejects an item with %s, and names where', (_, item, where) => {
    expect(() => parseEnvironment(withWindows([item]))).toThrow(where);
  });

  it('rejects a list that is not a list', () => {
    expect(() => parseEnvironment(withWindows({ pane: '%1' }))).toThrow('agents: expected an array');
  });
});

describe('what the snapshot says of a Pane', () => {
  const parsed = (...agents: unknown[]) => parseEnvironment(withWindows(...agents));

  it('names the Agent of a Pane in any Window of any Session', () => {
    expect(paneAgentIn(parsed([], [claude]), '%65')).toMatchObject({ kind: 'agent', agent: { kind: 'claude', phase: 'starting' } });
  });

  it('says that a Pane in no list has no Agent, when the Host sends the lists', () => {
    expect(paneAgentIn(parsed([claude], []), '%99')).toEqual({ kind: 'none' });
    expect(paneAgentIn(parsed([]), '%99')).toEqual({ kind: 'none' });
  });

  it('says nothing for an older Host, with no snapshot, or with no Window at all', () => {
    expect(paneAgentIn(parsed(undefined), '%65')).toEqual({ kind: 'unsaid' });
    expect(paneAgentIn(null, '%65')).toEqual({ kind: 'unsaid' });
    expect(paneAgentIn(parseEnvironment(snapshotWith({})), '%65')).toEqual({ kind: 'unsaid' });
  });
});
