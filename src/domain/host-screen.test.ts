import { answered, asking, HOST_PROBLEM, refused, UNASKED, type Listing } from './host-listing';
import {
  firstReadAnswered,
  hostScreen,
  hostScreenNotice,
  hostScreenNotices,
  hostScreenTabs,
  runningSessions,
  tabOnShow,
  topicSections,
  type AttachPlace,
  type HostScreenNotice,
  type HostScreenRow,
  type HostScreenSection,
  type OpenableRow,
} from './host-screen';
import type { Session } from '@/tmux/tmux-client';
import type { SessionOnHost } from '@/topics/session-action';
import type { CardSection } from '@/topics/topic-action';
import type {
  BoardSessionId,
  Card,
  EnvironmentSnapshot,
  Mark,
  SessionId,
  TopicId,
  TopicState,
  Unpinned,
} from '@/topics/environment';
import benchLineFixture from '@/topics/__fixtures__/environment-bench-line.json';
import { parseEnvironment } from '@/topics/environment';
import type { HostCliOutcome, HostCliState } from '@/topics/host-cli-install';
import {
  lastSnapshot,
  listedSessions,
  TOPICS_UNASKED,
  topicsUnavailable,
  withHostCli,
  type Freshness,
  type HostTopics,
  type Shown,
} from '@/topics/host-topics';

/** A snapshot as the feed hands it on: the time is the Freshness's business, not these tests'. */
const got = (snapshot: EnvironmentSnapshot): Shown => ({ received: { snapshot, at: 0 }, doubt: null });
const CURRENT: Freshness = { kind: 'current' };

const running = (name: string, windowCount = 1): Session => ({ name, windowCount });

const sessionRow = (name: string, topicLabel: string | null = null, windowCount?: number, onHost?: SessionOnHost): HostScreenRow =>
  ({ kind: 'session', name, windowCount, topicLabel, ...(onHost === undefined ? {} : { onHost }) });
const note = (text: string) => ({ kind: 'note', text }) as const;

const INSTALL_RUNNING: HostCliState = { kind: 'running' };
const installDone = (kind: HostCliOutcome, text: string): HostCliState => ({
  kind: 'done',
  result: { kind, text, line: kind === 'failed' || kind === 'skipped' ? `${kind}: ${text}` : `${kind} ${text}` },
});

const topicsSection = (...rows: HostScreenRow[]): HostScreenSection => ({ id: 'topics', title: 'Board', rows });
const sessionsSection = (...rows: HostScreenRow[]): HostScreenSection => ({ id: 'sessions', title: null, rows });

// What the Board tab shows before the Host has answered about Topics: nothing under the Wait.
const CHECKING_TOPICS: HostScreenNotice = { kind: 'wait', key: 'host-checking-topics', text: 'Checking Topics…' };

interface TopicsCase {
  name: string;
  topics: HostTopics;
  attach?: AttachPlace | null;
  opened?: ReadonlySet<OpenableRow>;
  appearance?: 'light' | 'dark';
  sections: HostScreenSection[];
  /** What the screen says outside its rows. None when omitted. */
  notices?: HostScreenNotice[];
}

const sid = (id: string) => id as SessionId;
const tid = (id: string) => id as TopicId;

const liveBoardSession = (session: string, name: string, section: CardSection, mark: Mark | null = null): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'live-session', session: sid(session) }, name, mark, pinned: section === 'pinned', section });
const dormantBoardSession = (id: string, name: string, section: CardSection): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'dormant-session', id: id as BoardSessionId }, name, mark: null, pinned: section === 'pinned', section });

const topicCard = (
  id: string,
  over: {
    state?: TopicState;
    mark?: Mark | null;
    note?: string | null;
    tags?: string[];
    sessions?: SessionId[];
  } = {},
): Card => ({
  kind: 'topic',
  mark: over.mark ?? null,
  sessions: over.sessions ?? [],
  topic: {
    id: tid(id),
    label: `Topic ${id}`,
    note: over.note ?? null,
    tags: over.tags ?? [],
    state: over.state ?? 'live',
  },
});

const topicRow = (
  id: string,
  over: Partial<Extract<HostScreenRow, { kind: 'topic' }>> = {},
): HostScreenRow => ({
  kind: 'topic',
  id: tid(id),
  label: `Topic ${id}`,
  note: null,
  tags: [],
  mark: null,
  pinned: false,
  section: 'unbenched',
  dimmed: false,
  // The seed's content is checked once, below, and in topic-detail.test.ts.
  seed: expect.objectContaining({ id: tid(id) }) as Extract<HostScreenRow, { kind: 'topic' }>['seed'],
  ...over,
});

const snapshotSession = (id: string, name: string, topic: string | null) => ({
  id: sid(id),
  name,
  activity: 0,
  mark: null,
  topic: topic === null ? null : tid(topic),
  windows: null,
});

function snapshot(over: Partial<EnvironmentSnapshot> = {}): EnvironmentSnapshot {
  return {
    sidebar: null,
    tags: [],
    sessions: [],
    pinned: [],
    unpinned: benchLine({ above: [] }),
    no_topic: [],
    ...over,
  };
}

const listed = (over: Partial<EnvironmentSnapshot>): HostTopics => ({
  kind: 'listed',
  ...got(snapshot(over)),
});

const CLOSED = new Set<OpenableRow>();

const section = (
  id: HostScreenSection['id'],
  title: string | null,
  ...rows: HostScreenRow[]
): HostScreenSection => ({ id, title, rows });

const unbenchedSection = (...rows: HostScreenRow[]): HostScreenSection => section('unbenched', 'Unbenched', ...rows);

/** A Bench line answer with no card on either side, unless told. */
const benchLine = (over: Partial<Unpinned> = {}): Unpinned => ({ above: [], below: [], ...over });

// `odd` has a colour the phone cannot read. `gone` is a Tag the Config no
// longer defines, which a Topic record can still hold.
const TAGS: EnvironmentSnapshot['tags'] = [
  { name: 'work', color: { light: { kind: 'system', name: 'orange' }, dark: { kind: 'system', name: 'orange' } } },
  { name: 'ui', color: { light: { kind: 'rgb', hex: '#112233' }, dark: { kind: 'system', name: 'blue' } } },
  { name: 'odd', color: { light: null, dark: null } },
];
// The Topic's own order, which the Mac does not draw in.
const TAG_NAMES = ['gone', 'ui', 'odd', 'work'];

describe('the Board tab of the Host Screen', () => {
  it.each<TopicsCase>([
    {
      name: 'puts the Pinned cards in their own section, and the places in the order they came',
      topics: listed({
        pinned: [topicCard('p')],
        unpinned: benchLine({ above: [topicCard('z'), topicCard('a')] }),
      }),
      sections: [
        section('pinned', 'Pinned', topicRow('p', { pinned: true, section: 'pinned' })),
        unbenchedSection(topicRow('z'), topicRow('a')),
      ],
    },
    {
      name: 'draws Pinned, the cards above the Bench line, then a closed Bench row',
      topics: listed({
        pinned: [topicCard('p')],
        unpinned: benchLine({
          above: [topicCard('shown'), topicCard('also')],
          below: [topicCard('b1'), topicCard('b2')],
        }),
      }),
      sections: [
        section('pinned', 'Pinned', topicRow('p', { pinned: true, section: 'pinned' })),
        unbenchedSection(topicRow('shown'), topicRow('also')),
        section('bench', null, { kind: 'bench', opened: false }),
      ],
    },
    {
      name: 'opens the Bench row into its cards, in the order they came',
      topics: listed({ unpinned: benchLine({ below: [topicCard('b2'), topicCard('b1')] }) }),
      opened: new Set<OpenableRow>(['bench']),
      sections: [
        section('bench', null, { kind: 'bench', opened: true }, topicRow('b2', { section: 'bench' }), topicRow('b1', { section: 'bench' })),
      ],
    },
    {
      name: 'leaves out an empty Pinned and an empty Bench, and draws no Bench row with no card below the line',
      topics: listed({ unpinned: benchLine({ above: [topicCard('a')] }) }),
      sections: [unbenchedSection(topicRow('a'))],
    },
    {
      name: 'gives No Topic its own section after the Bench',
      topics: listed({
        sessions: [snapshotSession('$1', 'cook', null)],
        unpinned: benchLine({ below: [topicCard('b1')] }),
        no_topic: [sid('$1')],
      }),
      sections: [
        section('bench', null, { kind: 'bench', opened: false }),
        section('no-topic', null, { kind: 'no-topic', count: 1, opened: false }),
      ],
    },
    {
      name: 'says the error of a failed read in a notice, with Pinned under it',
      topics: {
        kind: 'failed',
        error: 'muxify exited with status 1',
        last: got(snapshot({ pinned: [topicCard('p')], unpinned: benchLine({ above: [topicCard('t1')] }) })),
      },
      notices: [{ kind: 'refused', key: 'host-refused-topics', message: 'muxify exited with status 1', blocks: false }],
      sections: [
        section('pinned', 'Pinned', topicRow('p', { pinned: true, section: 'pinned' })),
        unbenchedSection(topicRow('t1')),
      ],
    },
    {
      name: 'draws the Tags in Config order, in their light colours, and an undefined one last',
      topics: listed({ tags: TAGS, unpinned: benchLine({ above: [topicCard('t1', { tags: TAG_NAMES })] }) }),
      sections: [
        unbenchedSection(
          topicRow('t1', {
            tags: [
              { name: 'work', color: '#ff9500' },
              { name: 'ui', color: '#112233' },
              { name: 'odd', color: null },
              { name: 'gone', color: null },
            ],
          }),
        ),
      ],
    },
    {
      name: 'draws each Tag in the dark colour of its Config entry in dark appearance',
      appearance: 'dark',
      topics: listed({ tags: TAGS, unpinned: benchLine({ above: [topicCard('t1', { tags: TAG_NAMES })] }) }),
      sections: [
        unbenchedSection(
          topicRow('t1', {
            tags: [
              { name: 'work', color: '#ff9f0a' },
              { name: 'ui', color: '#0a84ff' },
              { name: 'odd', color: null },
              { name: 'gone', color: null },
            ],
          }),
        ),
      ],
    },
    {
      name: 'shows the label, the Note and the mark of a Topic, and dims a Dormant and an Empty one',
      topics: listed({
        unpinned: benchLine({
          above: [
            topicCard('live', { note: 'Repro with seed 4411', mark: 'blocked' }),
            topicCard('sleeping', { state: 'dormant' }),
            topicCard('blank', { state: 'empty' }),
          ],
        }),
      }),
      sections: [
        unbenchedSection(
          topicRow('live', { note: 'Repro with seed 4411', mark: 'blocked' }),
          topicRow('sleeping', { dimmed: true }),
          topicRow('blank', { dimmed: true }),
        ),
      ],
    },
    {
      name: 'draws a live Board Session as its own card, named from the snapshot, and pinned when it is',
      topics: listed({
        sessions: [snapshotSession('$1', 'scratch', null), snapshotSession('$2', 'notes', null), snapshotSession('$3', 'logs', null)],
        pinned: [{ kind: 'session', mark: 'unread', sessions: [sid('$2')] }],
        unpinned: benchLine({
          above: [{ kind: 'session', mark: null, sessions: [sid('$1')] }, { kind: 'session', mark: null, sessions: [sid('$3')] }],
        }),
      }),
      sections: [
        section('pinned', 'Pinned', liveBoardSession('$2', 'notes', 'pinned', 'unread')),
        unbenchedSection(liveBoardSession('$1', 'scratch', 'unbenched'), liveBoardSession('$3', 'logs', 'unbenched')),
      ],
    },
    {
      name: 'draws a Dormant Board Session at its place by its name, with no live Session behind it',
      topics: listed({
        pinned: [{ kind: 'dormant_session', id: 's4' as BoardSessionId, name: 'logs' }],
        unpinned: benchLine({
          above: [
            { kind: 'dormant_session', id: 's2' as BoardSessionId, name: 'scratch' },
            { kind: 'dormant_session', id: 's1' as BoardSessionId, name: 'notes' },
          ],
        }),
      }),
      sections: [
        section('pinned', 'Pinned', dormantBoardSession('s4', 'logs', 'pinned')),
        unbenchedSection(dormantBoardSession('s2', 'scratch', 'unbenched'), dormantBoardSession('s1', 'notes', 'unbenched')),
      ],
    },
    {
      name: 'draws a card it does not know as a plain row: its Session names, else its kind',
      topics: listed({
        sessions: [snapshotSession('$1', 'one', null), snapshotSession('$2', 'two', null)],
        unpinned: benchLine({
          above: [
            { kind: 'unknown', sourceKind: 'folder', mark: null, sessions: [sid('$1'), sid('$2')] },
            { kind: 'unknown', sourceKind: 'banner', mark: null, sessions: [] },
          ],
        }),
      }),
      sections: [
        unbenchedSection({ kind: 'unknown-card', text: 'one, two' }, { kind: 'unknown-card', text: 'banner' }),
      ],
    },
    {
      name: 'gives a Topic row the card and its Sessions before the Attach reads the Topic',
      topics: listed({
        sessions: [snapshotSession('$1', 'cook', 't1'), snapshotSession('$2', 'work', 't1')],
        unpinned: benchLine({
          above: [topicCard('t1', { note: 'Repro', tags: ['work'], sessions: [sid('$2'), sid('$1')] })],
        }),
      }),
      sections: [
        unbenchedSection(
          topicRow('t1', {
            note: 'Repro',
            tags: [{ name: 'work', color: null }],
            seed: {
              id: tid('t1'),
              label: 'Topic t1',
              note: 'Repro',
              tags: ['work'],
              state: 'live',
              agentPanes: [],
              sessions: [
                { id: sid('$2'), name: 'work', windows: null },
                { id: sid('$1'), name: 'cook', windows: null },
              ],
            },
          }),
        ),
      ],
    },
    {
      name: 'ends the list with one closed No Topic row',
      topics: listed({
        sessions: [snapshotSession('$1', 'cook', null), snapshotSession('$2', 'work', 't1')],
        unpinned: benchLine({ above: [topicCard('t1')] }),
        no_topic: [sid('$1')],
      }),
      sections: [
        unbenchedSection(topicRow('t1')),
        section('no-topic', null, { kind: 'no-topic', count: 1, opened: false }),
      ],
    },
    {
      name: 'opens the No Topic row into plain Session rows, in the order they came',
      topics: listed({
        sessions: [snapshotSession('$1', 'zeta', null), snapshotSession('$2', 'alpha', null)],
        unpinned: benchLine({ above: [topicCard('t1')] }),
        no_topic: [sid('$1'), sid('$2')],
      }),
      opened: new Set<OpenableRow>(['no-topic']),
      sections: [
        unbenchedSection(topicRow('t1')),
        section(
          'no-topic',
          null,
          { kind: 'no-topic', count: 2, opened: true },
          sessionRow('zeta'),
          sessionRow('alpha'),
        ),
      ],
    },
    {
      name: 'has no No Topic row when every Session is in a Topic',
      topics: listed({
        sessions: [snapshotSession('$1', 'work', 't1')],
        unpinned: benchLine({ above: [topicCard('t1')] }),
      }),
      sections: [unbenchedSection(topicRow('t1'))],
    },
    {
      name: 'shows only the No Topic section when the list has no Topic cards',
      topics: listed({
        sessions: [snapshotSession('$1', 'cook', null)],
        no_topic: [sid('$1')],
      }),
      sections: [section('no-topic', null, { kind: 'no-topic', count: 1, opened: false })],
    },
    {
      name: 'opens No Topic separately while the Bench stays closed',
      topics: listed({
        sessions: [snapshotSession('$1', 'cook', null)],
        unpinned: benchLine({ below: [topicCard('b1')] }),
        no_topic: [sid('$1')],
      }),
      opened: new Set<OpenableRow>(['no-topic']),
      sections: [
        section('bench', null, { kind: 'bench', opened: false }),
        section('no-topic', null, { kind: 'no-topic', count: 1, opened: true }, sessionRow('cook')),
      ],
    },
    {
      name: 'says so when the Host has no Topics at all',
      topics: listed({}),
      sections: [unbenchedSection(note('No Topics yet.'))],
    },
    {
      name: 'waits while the first read of Topics is in flight, with no row',
      topics: { kind: 'loading', last: null },
      notices: [CHECKING_TOPICS],
      sections: [],
    },
    {
      name: 'draws the last snapshot while it reads again',
      topics: { kind: 'loading', last: got(snapshot({ unpinned: benchLine({ above: [topicCard('t1')] }) })) },
      sections: [unbenchedSection(topicRow('t1'))],
    },
    {
      name: 'says there are no Topics on a Host with no Host CLI',
      topics: { kind: 'absent' },
      sections: [topicsSection(note('No Topics on this Host'))],
    },
    {
      name: 'says the Host CLI is being installed on a Host with none',
      topics: withHostCli({ kind: 'absent' }, INSTALL_RUNNING),
      notices: [{ kind: 'wait', key: 'host-cli', text: 'Installing Muxify on this Host…' }],
      sections: [],
    },
    {
      name: 'says a Host CLI too old for a Host Server is being updated, with nothing under it',
      topics: withHostCli({ kind: 'unavailable', host: 'Mac', reason: 'x' }, INSTALL_RUNNING),
      notices: [{ kind: 'wait', key: 'host-cli', text: 'Updating Muxify on this Host…' }],
      sections: [],
    },
    {
      name: 'says why the Host CLI could not be installed on a Host with none',
      topics: withHostCli({ kind: 'absent' }, installDone('failed', 'neither curl nor wget')),
      notices: [{ kind: 'refused', key: 'host-refused-topics', message: 'Could not install Muxify on this Host: neither curl nor wget', blocks: true }],
      sections: [],
    },
    {
      name: 'shows the Topics pushed after the install put a Host CLI there',
      topics: withHostCli(
        { kind: 'listed', ...got(snapshot({ unpinned: benchLine({ above: [topicCard('t1')] }) })) },
        installDone('installed', 'abc1234 1760000000'),
      ),
      sections: [unbenchedSection(topicRow('t1'))],
    },
    ...(['current', 'kept', 'skipped'] as const).flatMap((outcome) => [
      {
        name: `says there are no Topics on a Host with no Host CLI after an install that answered ${outcome}`,
        topics: withHostCli({ kind: 'absent' }, installDone(outcome, 'x')),
        sections: [topicsSection(note('No Topics on this Host'))],
      },
    ]),
    {
      name: 'shows the error of a failed read, and nothing under it without a last snapshot',
      topics: { kind: 'failed', error: 'muxify exited with status 1', last: null },
      notices: [{ kind: 'refused', key: 'host-refused-topics', message: 'muxify exited with status 1', blocks: true }],
      sections: [],
    },
    {
      name: 'shows the error of a failed read above the last snapshot',
      topics: {
        kind: 'failed',
        error: 'muxify exited with status 1',
        last: got(snapshot({ unpinned: benchLine({ above: [topicCard('t1')] }) })),
      },
      notices: [{ kind: 'refused', key: 'host-refused-topics', message: 'muxify exited with status 1', blocks: false }],
      sections: [unbenchedSection(topicRow('t1'))],
    },
  ])('$name', ({ topics, attach = null, opened = CLOSED, appearance = 'light', sections, notices = [] }) => {
    const input = { tab: 'board', listing: UNASKED, topics, attach, opened, appearance, problem: null, freshness: CURRENT } as const;
    expect(hostScreen(input)).toEqual(sections);
    expect(hostScreenNotices(input)).toEqual(notices);
  });
});

describe('the Host Screen, against the snapshot `environment show` gave on the Mac', () => {
  const mac = parseEnvironment(benchLineFixture);

  it('draws the sections and cards in the order the Mac sent them', () => {
    const sections = hostScreen({
      tab: 'board',
      listing: UNASKED,
      attach: null,
      topics: { kind: 'listed', ...got(mac) },
      opened: new Set<OpenableRow>(['bench']),
      appearance: 'dark',
      problem: null,
      freshness: CURRENT,
    });
    const ids = (cards: Card[]) => cards.map((card) => (card.kind === 'topic' ? card.topic.id : card.kind));
    const rowIds = (rows: HostScreenRow[]) =>
      rows.flatMap((row) => (row.kind === 'topic' ? [row.id] : []));

    expect(sections.map((shown) => shown.id)).toEqual(['pinned', 'unbenched', 'bench', 'no-topic']);
    expect(sections.map((shown) => shown.title)).toEqual(['Pinned', 'Unbenched', null, null]);
    expect(rowIds(sections[0]?.rows ?? [])).toEqual(ids(mac.pinned));
    expect(rowIds(sections[1]?.rows ?? [])).toEqual(ids(mac.unpinned.above));
    expect(rowIds(sections[2]?.rows ?? [])).toEqual(ids(mac.unpinned.below));
    expect(sections[1]?.rows[0]).toMatchObject({ tags: [{ name: 'personal', color: '#7fa88a' }] });
  });

  it('lists every Session on the Sessions tab, in the order `environment show` gave', () => {
    const [sessions] = hostScreen({
      tab: 'sessions',
      listing: answered(listedSessions(mac)),
      topics: { kind: 'listed', ...got(mac) },
      attach: null,
      opened: CLOSED,
      appearance: 'light',
      problem: null,
      freshness: CURRENT,
    });

    expect(sessions?.rows.map((row) => ('name' in row ? row.name : row.kind))).toEqual(mac.sessions.map((session) => session.name));
  });
});

describe('topicSections, the Topics a list of Sessions shows under itself', () => {
  const mac = parseEnvironment(benchLineFixture);

  it('lists every Topic of the Host, the Bench too, and no Session or place', () => {
    const topicIds = (cards: Card[]) => cards.flatMap((card) => (card.kind === 'topic' ? [card.topic.id] : []));
    const { sections } = topicSections({ kind: 'listed', ...got(mac) }, 'dark');
    const rows = sections.flatMap((section) => section.rows);

    expect(rows.every((row) => row.kind === 'topic')).toBe(true);
    expect(rows.flatMap((row) => (row.kind === 'topic' ? [row.id] : []))).toEqual(
      topicIds([...mac.pinned, ...mac.unpinned.above, ...mac.unpinned.below]),
    );
    expect(sections.every((section) => section.title !== null)).toBe(true);
  });

  it('says why there are no Topics, in a notice and not in a row', () => {
    expect(topicSections(TOPICS_UNASKED, 'dark')).toEqual({ sections: [], notices: [CHECKING_TOPICS] });
    // The sheet's other tabs work, so a refusal there is an Event and does not lock them.
    expect(topicSections({ kind: 'failed', error: 'no route', last: null }, 'dark')).toEqual({
      sections: [],
      notices: [{ kind: 'refused', key: 'host-refused-topics', message: 'no route', blocks: false }],
    });
    expect(topicSections({ kind: 'listed', ...got(mac) }, 'dark').notices).toEqual([]);
  });
});

describe('firstReadAnswered, which the Host Screen waits for before it draws the Host', () => {
  const listed: HostTopics = { kind: 'listed', ...got(parseEnvironment(benchLineFixture)) };

  it.each<{ name: string; listing: Listing; topics: HostTopics; answered: boolean }>([
    { name: 'waits while the first read is in flight', listing: UNASKED, topics: TOPICS_UNASKED, answered: false },
    { name: 'waits for the Topics, which say the tabs', listing: answered([running('main')]), topics: TOPICS_UNASKED, answered: false },
    { name: 'draws once both have answered', listing: answered([running('main')]), topics: listed, answered: true },
    { name: 'draws a Host with no Host CLI', listing: answered([running('main')]), topics: { kind: 'absent' }, answered: true },
    { name: 'does not wait again on a later read', listing: asking(answered([running('main')])), topics: { kind: 'loading', last: got(parseEnvironment(benchLineFixture)) }, answered: true },
    { name: 'takes a refusal as the answer', listing: refused('This Host is no longer saved.'), topics: TOPICS_UNASKED, answered: true },
  ])('$name', ({ listing, topics, answered: expected }) => {
    expect(firstReadAnswered({ listing, topics })).toBe(expected);
  });
});

describe('the tabs of the Host Screen', () => {
  const withSidebar = (sidebar: EnvironmentSnapshot['sidebar']) => listed({ sidebar });

  it.each<{ name: string; topics: HostTopics; tabs: string[] }>([
    { name: 'shows both for a Host CLI that does not say', topics: withSidebar(null), tabs: ['board', 'sessions'] },
    { name: 'shows both when the Config has both on', topics: withSidebar({ topics: true, sessions: true }), tabs: ['board', 'sessions'] },
    { name: 'shows only the Board when the Config has Sessions off', topics: withSidebar({ topics: true, sessions: false }), tabs: ['board'] },
    { name: 'shows only Sessions when the Config has Topics off', topics: withSidebar({ topics: false, sessions: true }), tabs: ['sessions'] },
    { name: 'shows both when the Config has both off, which leaves no view', topics: withSidebar({ topics: false, sessions: false }), tabs: ['board', 'sessions'] },
    { name: 'shows only Sessions on a Host with no Host CLI', topics: { kind: 'absent' }, tabs: ['sessions'] },
    { name: 'shows only Sessions while the Host CLI is installed', topics: { kind: 'installing' }, tabs: ['sessions'] },
    { name: 'shows only Sessions while an old Host CLI is updated', topics: { kind: 'updating', last: got(snapshot()) }, tabs: ['sessions'] },
    { name: 'shows only Sessions when the Topics read failed and there is no snapshot', topics: { kind: 'failed', error: 'no route', last: null }, tabs: ['sessions'] },
    { name: 'keeps the tabs of the last snapshot through a failed read', topics: { kind: 'failed', error: 'no route', last: got(snapshot()) }, tabs: ['board', 'sessions'] },
    { name: 'keeps the tabs of the last snapshot while it reads again', topics: { kind: 'loading', last: got(lastSnapshot(withSidebar({ topics: true, sessions: false }))!) }, tabs: ['board'] },
  ])('$name', ({ topics, tabs }) => {
    expect(hostScreenTabs(topics)).toEqual(tabs);
  });

  it('opens on the tab the user last chose on this Host, when it is on show', () => {
    expect(tabOnShow('sessions', ['board', 'sessions'])).toBe('sessions');
    expect(tabOnShow(undefined, ['board', 'sessions'])).toBe('board');
    expect(tabOnShow('board', ['sessions'])).toBe('sessions');
  });
});

describe('the Sessions tab of the Host Screen', () => {
  const sessions = (listing: Listing, topics: HostTopics) =>
    hostScreen({ tab: 'sessions', listing, topics, attach: null, opened: CLOSED, appearance: 'light', problem: null, freshness: CURRENT });
  const notices = (listing: Listing, topics: HostTopics) =>
    hostScreenNotices({ tab: 'sessions', listing, topics, attach: null, opened: CLOSED, appearance: 'light', problem: null, freshness: CURRENT });
  const withTopics = listed({
    sessions: [
      { ...snapshotSession('$1', 'zeta', 't1'), windows: [] },
      snapshotSession('$2', 'alpha', null),
      snapshotSession('$3', 'benched', 'b1'),
    ],
    unpinned: benchLine({ above: [topicCard('t1')], below: [topicCard('b1')] }),
    no_topic: [sid('$2')],
  });

  it('lists every running Session in the order of the Listing, with its Topic under the name, and no Bench', () => {
    expect(sessions(answered([running('zeta', 3), running('alpha'), running('benched', 2)]), withTopics)).toEqual([
      sessionsSection(
        sessionRow('zeta', 'Topic t1', 3, { id: sid('$1'), inTopic: true }),
        sessionRow('alpha', 'No Topic', 1, { id: sid('$2'), inTopic: false }),
        sessionRow('benched', 'Topic b1', 2, { id: sid('$3'), inTopic: true }),
      ),
    ]);
  });

  it('says nothing about Topics for a Session the Host has not placed, or on a Host with none', () => {
    expect(sessions(answered([running('new')]), withTopics)).toEqual([sessionsSection(sessionRow('new', null, 1))]);
    expect(sessions(answered([running('main', 2)]), { kind: 'absent' })).toEqual([sessionsSection(sessionRow('main', null, 2))]);
  });

  it('counts the Windows from the snapshot when the Listing came from it', () => {
    const topics = listed({ sessions: [{ ...snapshotSession('$1', 'main', null), windows: [
      { id: '@1', index: 0, name: 'zsh', active: true, mark: null, browserTabs: { kind: 'unknown' }, agents: null },
      { id: '@2', index: 1, name: 'vim', active: false, mark: null, browserTabs: { kind: 'unknown' }, agents: null },
    ] }] });
    expect(runningSessions(answered([{ name: 'main', windowCount: undefined }]), topics)).toEqual([
      { name: 'main', windowCount: 2, topicLabel: null, onHost: { id: sid('$1'), inTopic: false } },
    ]);
  });

  it('says so when the Host has no Session', () => {
    expect(sessions(answered([]), withTopics)).toEqual([sessionsSection(note('No Sessions on this Host.'))]);
  });

  it('says the refusal of a Host that could not be asked in a notice', () => {
    expect(sessions(refused('no route'), TOPICS_UNASKED)).toEqual([]);
    expect(notices(refused('no route'), TOPICS_UNASKED)).toEqual([{ kind: 'refused', key: 'host-refused-listing', message: 'no route', blocks: true }]);
  });

  it('waits for the first Sessions with a notice and no row', () => {
    expect(sessions(UNASKED, TOPICS_UNASKED)).toEqual([]);
    expect(notices(UNASKED, TOPICS_UNASKED)).toEqual([{ kind: 'wait', key: 'host-checking-sessions', text: 'Checking Sessions…' }]);
  });

  it.each<{ name: string; topics: HostTopics; notice: HostScreenNotice }>([
    { name: 'the Host CLI is being installed', topics: withHostCli({ kind: 'absent' }, INSTALL_RUNNING), notice: { kind: 'wait', key: 'host-cli', text: 'Installing Muxify on this Host…' } },
    { name: 'an old Host CLI is being updated', topics: withHostCli({ kind: 'unavailable', host: 'Mac', reason: 'x' }, INSTALL_RUNNING), notice: { kind: 'wait', key: 'host-cli', text: 'Updating Muxify on this Host…' } },
    {
      name: 'the Host CLI could not be installed',
      topics: withHostCli({ kind: 'absent' }, installDone('failed', 'neither curl nor wget')),
      notice: { kind: 'refused', key: 'host-refused-topics', message: 'Could not install Muxify on this Host: neither curl nor wget', blocks: false },
    },
  ])('says in a notice why the Host has no Board tab, when $name', ({ topics, notice }) => {
    expect(sessions(answered([running('main')]), topics)).toEqual([sessionsSection(sessionRow('main', null, 1))]);
    expect(notices(answered([running('main')]), topics)).toEqual([notice]);
  });

  it('says above the Sessions why a Host with no Host Server has no Board tab', () => {
    const topics: HostTopics = { kind: 'unavailable', host: 'Mac', reason: 'x' };
    expect(sessions(answered([running('main')]), topics)).toEqual([
      sessionsSection(note(topicsUnavailable('Mac', 'x')), sessionRow('main', null, 1)),
    ]);
  });

  it('says nothing above the Sessions of a Host with no Host CLI, or of one whose Board tab has the error', () => {
    expect(sessions(answered([running('main')]), { kind: 'absent' })[0]?.rows).toHaveLength(1);
    expect(sessions(answered([]), { kind: 'failed', error: 'no route', last: got(snapshot()) })[0]?.rows).toEqual([
      note('No Sessions on this Host.'),
    ]);
  });
});

describe('the Bench peek, which shows where the Attach is while the Bench row hides it', () => {
  const host = listed({
    sessions: [
      snapshotSession('$1', 'benched/b2', 'b2'),
      snapshotSession('$2', 'loose', null),
      snapshotSession('$3', 'placed/t1', 't1'),
      snapshotSession('$4', 'locked', null),
    ],
    unpinned: benchLine({
      above: [topicCard('t1')],
      below: [topicCard('b1'), topicCard('b2'), { kind: 'session', mark: null, sessions: [sid('$4')] }],
    }),
    no_topic: [sid('$2')],
  });
  const benchRows = (attach: AttachPlace | null, opened: OpenableRow[] = []) =>
    hostScreen({ tab: 'board', listing: UNASKED, topics: host, attach, opened: new Set(opened), appearance: 'light', problem: null, freshness: CURRENT })
      .find((shown) => shown.id === 'bench')?.rows;
  const CLOSED_BENCH: HostScreenRow = { kind: 'bench', opened: false };

  it('hides every Benched card with no Attach on the Host', () => {
    expect(benchRows(null)).toEqual([CLOSED_BENCH]);
  });

  it('shows the Benched card of the Topic the Attach holds, and no other', () => {
    expect(benchRows({ sessionName: 'benched/b2', topic: tid('b2') })).toEqual([CLOSED_BENCH, topicRow('b2', { section: 'bench' })]);
  });

  it('finds the Topic from the Session when the Attach holds none', () => {
    expect(benchRows({ sessionName: 'benched/b2', topic: null })).toEqual([CLOSED_BENCH, topicRow('b2', { section: 'bench' })]);
  });

  it('shows the Benched card of a live Board Session that the Attach is on', () => {
    expect(benchRows({ sessionName: 'locked', topic: null })).toEqual([
      CLOSED_BENCH,
      liveBoardSession('$4', 'locked', 'bench'),
    ]);
  });

  it('shows the Session of the Attach under the Bench row when it is in No Topic', () => {
    expect(benchRows({ sessionName: 'loose', topic: null })).toEqual([CLOSED_BENCH, sessionRow('loose')]);
  });

  it('leaves that Session to the No Topic row once the row is opened', () => {
    expect(benchRows({ sessionName: 'loose', topic: null }, ['no-topic'])).toEqual([CLOSED_BENCH]);
  });

  it('keeps that Session under the row of an opened Bench, above its cards, as the Mac does', () => {
    expect(benchRows({ sessionName: 'loose', topic: null }, ['bench'])?.slice(0, 2)).toEqual([
      { kind: 'bench', opened: true },
      sessionRow('loose'),
    ]);
  });

  it('shows nothing more for an Attach whose Topic is In Play, or whose Session the Host does not list', () => {
    expect(benchRows({ sessionName: 'placed/t1', topic: tid('t1') })).toEqual([CLOSED_BENCH]);
    expect(benchRows({ sessionName: 'gone', topic: null })).toEqual([CLOSED_BENCH]);
  });

  it('shows the Session of the Attach in No Topic on a Host with an empty Bench', () => {
    const topics = listed({ sessions: [snapshotSession('$2', 'loose', null)], no_topic: [sid('$2')] });
    expect(hostScreen({ tab: 'board', listing: UNASKED, topics, attach: { sessionName: 'loose', topic: null }, opened: CLOSED, appearance: 'light', problem: null, freshness: CURRENT }))
      .toEqual([
        section('bench', null, sessionRow('loose')),
        section('no-topic', null, { kind: 'no-topic', count: 1, opened: false }),
      ]);
  });

  it('shows no peek in the Topics of the Title Sheet, where the Bench is open', () => {
    const rows = topicSections(host, 'light').sections.flatMap((shown) => shown.rows);
    expect(rows.filter((row) => row.kind === 'session')).toEqual([]);
  });
});

describe('the freshness notice of the Host Screen', () => {
  const kept = got(snapshot({ sessions: [snapshotSession('$1', 'work', 't1')], unpinned: benchLine({ above: [topicCard('t1')] }) }));
  const keptWithPinned = got(snapshot({
    sessions: [snapshotSession('$1', 'work', 't1')],
    pinned: [topicCard('p')],
    unpinned: benchLine({ above: [topicCard('t1')] }),
  }));
  const input = (tab: 'board' | 'sessions', topics: HostTopics, freshness: Freshness, listing: Listing = answered([running('work')])) =>
    ({ tab, listing, topics, attach: null, opened: CLOSED, appearance: 'light', problem: null, freshness }) as const;
  const screen = (...args: Parameters<typeof input>) => hostScreen(input(...args));
  const notices = (...args: Parameters<typeof input>) => hostScreenNotices(input(...args));
  const ids = (sections: HostScreenSection[]) => sections.map((shown) => shown.id);

  it.each(['board', 'sessions'] as const)('says "Updating…" as a Wait over the old list on the %s tab, and keeps its rows', (tab) => {
    const args = [tab, { kind: 'loading', last: kept }, { kind: 'updating' }] as const;

    expect(notices(...args)).toEqual([{ kind: 'wait', key: 'host-updating', text: 'Updating…' }]);
    expect(screen(...args).flatMap((shown) => shown.rows).map((row) => row.kind)).toEqual(tab === 'board' ? ['topic'] : ['session']);
  });

  it('draws no status section for "Updating…", so Pinned stays the first list', () => {
    const shown = screen('board', { kind: 'loading', last: keptWithPinned }, { kind: 'updating' });

    expect(ids(shown)).toEqual(['pinned', 'unbenched']);
    expect(shown[0]).toEqual(section('pinned', 'Pinned', topicRow('p', { pinned: true, section: 'pinned' })));
  });

  it('says nothing while a recent list waits quietly', () => {
    const quiet = screen('board', { kind: 'listed', ...kept, doubt: { since: 0, asked: 0 } }, { kind: 'quiet', until: 30_000 });

    expect(quiet).toEqual(screen('board', { kind: 'listed', ...kept }, CURRENT));
    expect(ids(quiet)).toEqual(['unbenched']);
  });

  it.each([
    { name: 'with no pinned Topics', last: kept, lists: ['unbenched'] },
    { name: 'with pinned Topics', last: keptWithPinned, lists: ['pinned', 'unbenched'] },
  ])('says how old a list it could not update is in a notice, in place of the refusal, and keeps the list, $name', ({ last, lists }) => {
    const failed: HostTopics = { kind: 'failed', error: 'no route', last };
    const args = ['board', failed, { kind: 'not-updated', at: 5, error: 'no route' }, refused('no route')] as const;

    expect(ids(screen(...args))).toEqual(lists);
    expect(notices(...args)).toEqual([{ kind: 'not-updated', key: 'host-not-updated', at: 5, message: 'no route' }]);
  });
});

describe('the Host Problem on the Host Screen', () => {
  const problem = { title: 'Could not reach mac', detail: 'The Host did not answer in time.' };
  const unreachable: HostTopics = { kind: 'host-problem', last: null };

  it.each(['sessions', 'board'] as const)('is one notice on the %s tab, however many reads of the Host met it', (tab) => {
    const input = { tab, listing: HOST_PROBLEM, topics: unreachable, attach: null, opened: CLOSED, appearance: 'light', problem, freshness: CURRENT } as const;

    expect(hostScreen(input)).toEqual([]);
    expect(hostScreenNotices(input)).toEqual([{ kind: 'host-problem', ...problem }]);
  });

  // The cached snapshot stays in the state, so the Topics come back with no
  // spinner, but the screen draws none of it.
  const cached: HostTopics = {
    kind: 'host-problem',
    last: got(snapshot({ pinned: [topicCard('pinned')], unpinned: benchLine({ above: [topicCard('playing')] }) })),
  };

  it.each(['sessions', 'board'] as const)('drops the cached Topics on the %s tab, and stands alone', (tab) => {
    const input = { tab, listing: HOST_PROBLEM, topics: cached, attach: null, opened: CLOSED, appearance: 'light', problem, freshness: CURRENT } as const;

    expect(hostScreen(input)).toEqual([]);
    expect(hostScreenNotices(input)).toEqual([{ kind: 'host-problem', ...problem }]);
  });

  it.each([
    { name: 'with no pinned Topics', pinned: [], lists: ['unbenched'] },
    { name: 'with pinned Topics', pinned: [topicCard('p')], lists: ['pinned', 'unbenched'] },
  ])('says the Host Problem in a notice over a list still on show, $name', ({ pinned, lists }) => {
    const topics = listed({ pinned, unpinned: benchLine({ above: [topicCard('t1')] }) });
    const input = { tab: 'board', listing: answered([]), topics, attach: null, opened: CLOSED, appearance: 'light', problem, freshness: { kind: 'updating' } } as const;
    const sections = hostScreen(input);

    expect(sections.map((shown) => shown.id)).toEqual(lists);
    expect(hostScreenNotices(input)).toEqual([{ kind: 'host-problem', ...problem }, { kind: 'wait', key: 'host-updating', text: 'Updating…' }]);
  });

  it('drops the cached Topics from the Title Sheet too', () => {
    expect(topicSections(cached, 'light').sections).toEqual([]);
  });

  it('leaves a refusal from a Host that answered as its own notice, with no Host Problem', () => {
    const input = { tab: 'sessions', listing: refused('no server running'), topics: unreachable, attach: null, opened: CLOSED, appearance: 'light', problem: null, freshness: CURRENT } as const;

    expect(hostScreenNotices(input)).toEqual([{ kind: 'refused', key: 'host-refused-listing', message: 'no server running', blocks: true }]);
  });

  it('counts as the first answer, so the screen draws its row', () => {
    expect(firstReadAnswered({ listing: HOST_PROBLEM, topics: unreachable })).toBe(true);
  });
});

describe('the Host Screen notice, as a candidate', () => {
  const noop = () => {};
  const closing = { at: 30, onClose: noop };
  const now = 2 * 3_600_000 + 5;
  const of = (notice: HostScreenNotice) => hostScreenNotice(notice, { retrying: true, onRetry: noop, closing, now });

  it('waits as a Wait under the key of its source', () => {
    expect(of({ kind: 'wait', key: 'host-checking-topics', text: 'Checking Topics…' })).toEqual({ kind: 'wait', key: 'host-checking-topics', title: 'Checking Topics…' });
  });

  it('blocks on a refusal that the rows need, and the Host Problem, with Try again', () => {
    expect(of({ kind: 'refused', key: 'host-refused-listing', message: 'no server', blocks: true }))
      .toMatchObject({ kind: 'blocker', title: 'no server', retrying: true, actions: [{ label: 'Try again' }] });
    expect(of({ kind: 'host-problem', title: 'Could not reach Dev', detail: 'Timed out' }))
      .toMatchObject({ kind: 'blocker', title: 'Could not reach Dev', reason: 'Timed out' });
  });

  it('is an Event with Try again and ✕ for a refusal where the rows still work, so they stay usable', () => {
    expect(of({ kind: 'refused', key: 'host-refused-topics', message: 'exit 1', blocks: false }))
      .toMatchObject({ kind: 'event', title: 'exit 1', at: 30, close: { by: 'x', actions: [{ label: 'Try again', disabled: true }] } });
  });

  it('is an Event that says how old the list is for a list not updated, because the old list still works', () => {
    expect(of({ kind: 'not-updated', key: 'host-not-updated', at: 5, message: 'no route' }))
      .toMatchObject({ kind: 'event', title: 'Not updated · 2 hr ago', reason: 'no route', at: 30, close: { by: 'x', actions: [{ label: 'Try again' }] } });
  });
});
