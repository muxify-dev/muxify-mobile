import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { CHROME } from '@/constants/app-theme';
import { rowCard, type HostScreenRow } from '@/domain/host-screen';
import type { HostBoard } from '@/domain/one-list';
import { QUIET_MS, viewportProbe } from '@/domain/viewport-probe';
import { rowHold, SETTLE_MS } from '@/domain/touch-hold';
import { RowHoldProvider } from '@/hooks/use-touch-hold';
import { createTestClock } from '@/lib/test-clock';
import type { Host as HostRecord } from '@/storage/records';
import { toolbarBadge, toolbarButton, toolbarMenuActions } from '@/test-support/toolbar';
import type { BoardCard } from '@/topics/board-card';
import type { TopicId } from '@/topics/environment';
import { compareKeys, parseSortKey, type SortKey } from '@/topics/sort-key';

import type { HostFeedProps, HostFeedState } from './home-host-feed';
import { describeSectionRow, refreshSectionRow } from './home-section-rows';
import { HomeBoard } from './home-board';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => (jest.requireActual('@/test-support/toolbar') as typeof import('@/test-support/toolbar')).mockStack);
jest.mock('@expo/ui/swift-ui', () => (jest.requireActual('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));

jest.mock('@/components/home-list-parts', () => (jest.requireActual('@/test-support/home-board-mocks') as typeof import('@/test-support/home-board-mocks'))
  .listPartsOnScreen(jest.requireActual('@/components/home-list-parts')));
jest.mock('@/components/host-screen-row-view', () => ({
  ...jest.requireActual('@/components/host-screen-row-view'),
  HostScreenRowView: 'mock-row',
}));

// A Host's feed is what the test says: it reports the state that the test last gave it.
const mockProps = new Map<string, HostFeedProps>();
jest.mock('@/components/home-host-feed', () => ({
  HostFeed: (props: HostFeedProps) => {
    mockProps.set(props.host.id, props);
    return null;
  },
}));

const key = (text: string) => parseSortKey(text)!;
const topic = (id: string, section: 'unbenched' | 'bench', sortKey: string): HostScreenRow =>
  ({ kind: 'topic', id: id as TopicId, label: id, section, pinned: false, sortKey: key(sortKey) }) as HostScreenRow;

function board(hostId: string, lineKey: string, unbenched: HostScreenRow[], bench: HostScreenRow[]): HostBoard {
  return {
    hostId,
    name: hostId.toUpperCase(),
    tab: 'board',
    keyed: true,
    lineKey: key(lineKey),
    sections: [
      { id: 'unbenched', title: 'unbenched', rows: unbenched },
      { id: 'bench', title: 'bench', rows: [{ kind: 'bench', opened: true }, ...bench] },
    ],
  };
}

/** Host A: a1=2, a2=8, line G, aX=M. Host B: b1=4, b2=6, line H, bX=J. */
const A = (a2 = '8') => board('a', 'G', [topic('a1', 'unbenched', '2'), topic('a2', 'unbenched', a2)], [topic('aX', 'bench', 'M')]);
/** The line at K puts bX above it: the Host draws bX in its unbenched section then. */
const B = (b1 = '4', line = 'H') => line === 'K'
  ? board('b', line, [topic('b1', 'unbenched', b1), topic('b2', 'unbenched', '6'), topic('bX', 'unbenched', 'J')], [])
  : board('b', line, [topic('b1', 'unbenched', b1), topic('b2', 'unbenched', '6')], [topic('bX', 'bench', 'J')]);

const hosts = ['a', 'b'].map((id) => ({ id, displayName: id.toUpperCase() }) as HostRecord);
const order = { a: jest.fn(), b: jest.fn() };

function stateOf(hostId: 'a' | 'b', listed: HostBoard, writes = 0, status: HostFeedState['status'] = null): HostFeedState {
  return {
    host: hosts.find((host) => host.id === hostId)!,
    board: listed,
    answered: true,
    refreshes: 0,
    edit: jest.fn(),
    status,
    retry: jest.fn(),
    sessionsOnly: false,
    hasTopics: true,
    actions: {} as HostFeedState['actions'],
    attachedFor: () => undefined,
    order: order[hostId],
    answeredWrites: writes,
    notices: [],
    newSession: jest.fn(),
    newTopic: jest.fn(),
    markAllRead: jest.fn(),
  };
}

const onMoving = jest.fn();

function mount() {
  const clock = createTestClock();
  const viewport = viewportProbe(clock);
  viewport.container({ y: 0, height: 1000 });
  const hold = rowHold(clock, refreshSectionRow, () => {}, { describe: describeSectionRow, viewport });
  hold.order(['one-list', ...hosts.map((host) => host.id)]);
  let view!: ReactTestRenderer;
  act(() => {
    view = create(
      <RowHoldProvider value={hold}>
        <HomeBoard hosts={hosts} hiddenHosts={[]} namings={null} lastOpened={null} palette={CHROME} holding toHost={undefined} settles={0} onScrolled={jest.fn()} onNotices={jest.fn()} onHide={jest.fn()} onMoving={onMoving} />
      </RowHoldProvider>,
    );
  });
  const settle = () => act(() => { clock.advance(SETTLE_MS + QUIET_MS + 100); });
  const feed = (hostId: 'a' | 'b', state: HostFeedState) => { act(() => mockProps.get(hostId)!.onFeed(state)); settle(); };
  const rows = () => view.root.findAll((node) => (node.type as unknown) === 'mock-row');
  const names = () => rows().map((node) => node.props.row.id ?? node.props.row.kind).join(' ');
  const row = (name: string) => rows().find((node) => (node.props.row.id ?? node.props.row.kind) === name)!;
  return { clock, hold, view, settle, feed, rows, names, row, stop: () => act(() => hold.stop()) };
}

type Mounted = ReturnType<typeof mount>;
const cardOf = (listed: HostBoard, id: string): BoardCard =>
  rowCard(listed.sections.flatMap((section) => section.rows).find((each) => 'id' in each && each.id === id)!)!;
const press = (node: ReactTestInstance) => act(() => node.props.move.onPress());
const startMove = (hostId: 'a' | 'b', card: BoardCard) => act(() => mockProps.get(hostId)!.onMove(hostId, card));
const cancel = (view: ReactTestRenderer) => act(() => toolbarButton(view, 'Cancel Move').props.onPress());
const putKey = (call: jest.Mock): SortKey => call.mock.calls.at(-1)![1].key;

describe('Home board: a Host that waits behind the pill, and a move', () => {
  let m: Mounted;
  beforeEach(() => {
    mockProps.clear();
    order.a.mockReset();
    order.b.mockReset();
    m = mount();
    m.feed('a', stateOf('a', A()));
    m.feed('b', stateOf('b', B()));
  });
  afterEach(() => {
    m.stop();
    act(() => m.view.unmount());
  });

  describe('a Host that is not live (ADR 0087)', () => {
    const LOST = { hostId: 'b', name: 'B', kind: 'problem', text: 'Could not reach B', tryAgain: true } as const;

    it('adds and removes no row when it is lost and comes back, and gives its cards the state', () => {
      m.feed('b', stateOf('b', B(), 0, LOST));
      expect(m.names()).toBe('a1 b1 b2 a2 bench');
      expect(m.hold.waiting()).toBeNull();
      m.feed('b', stateOf('b', B(), 0, null));
      expect(m.names()).toBe('a1 b1 b2 a2 bench');
    });

    it('keeps its state and Try again in the bar next to Cancel while a card moves', () => {
      const lost = stateOf('b', B(), 0, LOST);
      m.feed('b', lost);
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      expect(toolbarButton(m.view, 'Cancel Move')).toBeDefined();
      const items = toolbarMenuActions(m.view);
      expect(items.has('New Session')).toBe(false);
      act(() => m.view.root.findByProps({ testID: 'hosts-title' }).props.onPress());
      expect(lost.retry).toHaveBeenCalledTimes(1);
    });

    it('says the moved card in the bar, and nothing once the move ends', () => {
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      expect(onMoving).toHaveBeenLastCalledWith('a2');
      expect(m.names()).toBe('a1 b1 b2 a2 bench bX aX');
      cancel(m.view);
      m.settle();
      expect(onMoving).toHaveBeenLastCalledWith(null);
    });
  });

  it('draws the rows of both Hosts by key', () => {
    expect(m.names()).toBe('a1 b1 b2 a2 bench');
    expect(m.hold.waiting()).toBeNull();
  });

  describe('when Host b moves b1 to key A and the change waits', () => {
    beforeEach(() => {
      m.feed('b', stateOf('b', B('A')));
    });

    it('waits, and a move that starts and is cancelled draws the same rows and leaves Host b waiting', () => {
      expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
      expect(m.names()).toBe('a1 b1 b2 a2 bench');
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      expect(m.names()).toBe('a1 b1 b2 a2 bench bX aX');
      expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
      cancel(m.view);
      m.settle();
      expect(m.names()).toBe('a1 b1 b2 a2 bench');
      expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    });

    it('keeps the waiting changes and their Show item next to Cancel while a card moves, and Show shows the change', () => {
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      expect(toolbarButton(m.view, 'Cancel Move')).toBeDefined();
      expect(toolbarBadge(m.view, 'Waiting changes')).toBe('1');
      const show = [...toolbarMenuActions(m.view).entries()].find(([text]) => text.startsWith('Show'));
      expect(show).toBeDefined();
      act(() => show![1].props.onPress());
      expect(m.hold.waiting()).toBeNull();
    });

    it.each([
      ['above the first row', 'a1', (key: SortKey) => compareKeys(key, '2') < 0],
      ['across a Host boundary, between the drawn keys of a1 and b1 (b1 is drawn at 4, not at its newest A)', 'b1', (key: SortKey) => compareKeys('2', key) < 0 && compareKeys(key, '4') < 0],
      ['between b1 and b2', 'b2', (key: SortKey) => compareKeys('4', key) < 0 && compareKeys(key, '6') < 0],
      ['between the benched cards of two Hosts', 'bX', (key: SortKey) => compareKeys('J', key) < 0 && compareKeys(key, 'M') < 0],
      ['below the last row', 'aX', (key: SortKey) => compareKeys('M', key) < 0],
    ])('puts a2 %s', (_, target, fits) => {
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      press(m.row(target));
      const sent = order.a.mock.calls.at(-1)!;
      expect(sent[0]).toEqual(cardOf(A(), 'a2'));
      expect(sent[1].kind).toBe('put');
      expect(fits(putKey(order.a))).toBe(true);
      expect(order.b).not.toHaveBeenCalled();
      expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    });

    it('adopts Host a alone when the write of the move is answered, and Host b keeps waiting', () => {
      startMove('a', cardOf(A(), 'a2'));
      m.settle();
      press(m.row('bX'));
      m.feed('a', stateOf('a', A('3'), 1));
      expect(m.names()).toBe('a1 a2 b1 b2 bench');
      expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    });
  });

  it('waits when Host b moves its Bench line past bX while the Bench is open, and shows nothing of it until Show', () => {
    act(() => m.row('bench').props.actions.onToggle('bench'));
    m.settle();
    expect(m.names()).toBe('a1 b1 b2 a2 bench bX aX');
    m.feed('b', stateOf('b', B('4', 'K')));
    expect(m.hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    expect(m.names()).toBe('a1 b1 b2 a2 bench bX aX');
    act(() => m.hold.show());
    expect(m.names()).toBe('a1 b1 b2 a2 bX bench aX');
  });
});

describe('Home board: a Host that has not answered yet (ADR 0089)', () => {
  /** What a feed reports before its Host's first answer: no row, and `answered` false. */
  const silent = (hostId: 'a' | 'b'): HostFeedState => ({ ...stateOf(hostId, { ...(hostId === 'a' ? A() : B()), sections: [] }), answered: false });
  let m: Mounted;
  beforeEach(() => {
    mockProps.clear();
    m = mount();
    m.feed('a', stateOf('a', A()));
    m.feed('b', silent('b'));
  });
  afterEach(() => {
    m.stop();
    act(() => m.view.unmount());
  });

  it('shows the cards of the Host at once when it answers for the first time, whatever their keys, with no finger down', () => {
    expect(m.names()).toBe('a1 a2 bench');
    m.feed('b', stateOf('b', B('A')));
    expect(m.names()).toBe('a1 b2 a2 b1 bench');
    expect(m.hold.waiting()).toBeNull();
  });

  it('keeps the rows of a Host that answered when its feed reports no answer again, as when a try starts', () => {
    m.feed('b', stateOf('b', B()));
    expect(m.names()).toBe('a1 b1 b2 a2 bench');
    m.feed('b', silent('b'));
    expect(m.names()).toBe('a1 b1 b2 a2 bench');
  });

  it('shows them at the lift when a finger is down at the answer', () => {
    act(() => m.hold.touching(true));
    m.feed('b', stateOf('b', B('A')));
    expect(m.names()).toBe('a1 a2 bench');
    act(() => m.hold.touching(false));
    m.settle();
    expect(m.names()).toBe('a1 b2 a2 b1 bench');
    expect(m.hold.waiting()).toBeNull();
  });
});
