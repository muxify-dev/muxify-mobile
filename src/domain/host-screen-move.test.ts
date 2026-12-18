import type { BoardCard } from '@/topics/board-card';
import type { BoardSessionId, SessionId, TopicId } from '@/topics/environment';
import { parseSortKey } from '@/topics/sort-key';
import type { CardSection } from '@/topics/topic-action';
import type { DropAnchor } from '@/topics/topic-drop';

import type { HostScreenRow } from './host-screen';
import { moveTargetLabel, moveTargets, type HostPlace, type MoveTarget } from './host-screen-move';
import type { ListedRow, OneListSection } from './one-list';

const key = (text: string) => parseSortKey(text)!;

const withKey = (sortKey?: string) => (sortKey === undefined ? {} : { sortKey: key(sortKey) });
const topic = (id: string, section: CardSection, sortKey?: string): HostScreenRow =>
  ({ kind: 'topic', id: id as TopicId, label: id, section, pinned: section === 'pinned', ...withKey(sortKey) }) as HostScreenRow;
const live = (name: string, session: string, section: CardSection, sortKey?: string): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'live-session', session: session as SessionId }, name, mark: null, pinned: section === 'pinned', section, ...withKey(sortKey) });
const dormant = (name: string, id: string, section: CardSection, sortKey?: string): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'dormant-session', id: id as BoardSessionId }, name, mark: null, pinned: section === 'pinned', section, ...withKey(sortKey) });
/** A section of the list whose rows all belong to one Host, except the Bench row, which belongs to none. */
const section = (id: OneListSection['id'], rows: HostScreenRow[], hostId = 'h'): OneListSection => ({
  id,
  title: id,
  rows: rows.map((row, index): ListedRow => ({ hostId: row.kind === 'bench' ? null : hostId, row, index })),
});
/** The one Host, with no keys: what a Host was before the list had keys. */
const UNKEYED: ReadonlyMap<string, HostPlace> = new Map([['h', { keyed: false }]]);

/**
 * PinA, PinB and the Dormant Board Session logs are Pinned. Above the Bench
 * line are P1, P3, the live Board Session docs and the Dormant Board Session
 * notes. The Bench has B1, a card this phone does not know, and B2.
 */
const BOARD: OneListSection[] = [
  section('pinned', [topic('PinA', 'pinned'), topic('PinB', 'pinned'), dormant('logs', 's4', 'pinned')]),
  section('unbenched', [topic('P1', 'unbenched'), topic('P3', 'unbenched'), live('docs', '$9', 'unbenched'), dormant('notes', 's1', 'unbenched')]),
  section('bench', [
    { kind: 'bench', opened: true },
    topic('B1', 'bench'),
    { kind: 'unknown-card', text: 'new kind' },
    topic('B2', 'bench'),
  ]),
];

function name(row: HostScreenRow): string {
  switch (row.kind) {
    case 'topic':
      return row.label;
    case 'board-session':
      return row.name;
    default:
      return row.kind;
  }
}

/** The card a drop names, as the wire tells the kinds apart. */
function anchorName(anchor: DropAnchor): string {
  switch (anchor.kind) {
    case 'topic':
      return `topic ${anchor.id}`;
    case 'live-session':
      return `session ${anchor.session}`;
    case 'dormant-session':
      return `board session ${anchor.id}`;
  }
}

function command(target: MoveTarget): string {
  if (target.kind === 'order') return target.action;
  if (target.kind === 'put') return `put at ${target.key}${target.pastLine ? ' past the line' : ''}`;
  return `${target.drop.side} ${anchorName(target.drop.anchor)}`;
}

/** Each row's button and the command it sends, as the user of Home meets them. */
function offered(sections: OneListSection[], picked: string | BoardCard, hosts = UNKEYED, hostId = 'h', digit: () => number = () => 0): Record<string, string> {
  const card: BoardCard = typeof picked === 'string' ? { kind: 'topic', id: picked as TopicId } : picked;
  const { rows } = moveTargets(sections, { hostId, card }, hosts, digit);
  const out: Record<string, string> = {};
  for (const [listed, target] of rows) out[name(listed.row)] = `${moveTargetLabel(target)}: ${command(target)}`;
  return out;
}

describe('the targets for a Benched card', () => {
  it('moves it above every card before it, across the line too, and Unbenches on the line', () => {
    expect(offered(BOARD, 'B2')).toEqual({
      B1: 'Move above: before topic B1',
      P1: 'Move above: before topic P1',
      P3: 'Move above: before topic P3',
      docs: 'Move above: before session $9',
      notes: 'Move above: before board session s1',
      bench: 'Unbench: unbench',
    });
  });

  it('moves the top card below each card under it', () => {
    expect(offered(BOARD, 'B1')).toMatchObject({ B2: 'Move below: after topic B2' });
  });
});

describe('the targets for a card above the Bench line', () => {
  it('moves it below every card after it, across the line too, and Benches on the line', () => {
    expect(offered(BOARD, 'P1')).toEqual({
      P3: 'Move below: after topic P3',
      docs: 'Move below: after session $9',
      notes: 'Move below: after board session s1',
      B1: 'Move below: after topic B1',
      B2: 'Move below: after topic B2',
      bench: 'Bench: bench',
    });
  });

  it('has no Bench target when there is no Bench line row, since no card is below the line', () => {
    const none = [BOARD[0]!, BOARD[1]!];
    expect(Object.values(offered(none, 'P1')).join()).not.toContain('Bench');
  });
});

describe('the targets for a Board Session card', () => {
  it('moves a live one next to the cards on both sides of the line, and offers the Bench', () => {
    expect(offered(BOARD, { kind: 'live-session', session: '$9' as SessionId })).toEqual({
      P1: 'Move above: before topic P1',
      P3: 'Move above: before topic P3',
      notes: 'Move below: after board session s1',
      B1: 'Move below: after topic B1',
      B2: 'Move below: after topic B2',
      bench: 'Bench: bench',
    });
  });

  it('moves a Dormant one the same way, by its Board Session id', () => {
    expect(offered(BOARD, { kind: 'dormant-session', id: 's1' as BoardSessionId })).toMatchObject({
      P1: 'Move above: before topic P1',
      docs: 'Move above: before session $9',
      bench: 'Bench: bench',
    });
  });

  it('moves a Pinned one only among the Pinned cards', () => {
    expect(offered(BOARD, { kind: 'dormant-session', id: 's4' as BoardSessionId })).toEqual({
      PinA: 'Move above: before topic PinA',
      PinB: 'Move above: before topic PinB',
    });
  });
});

describe('Pinned cards', () => {
  it('move only among the Pinned cards', () => {
    expect(offered(BOARD, 'PinB')).toEqual({
      PinA: 'Move above: before topic PinA',
      logs: 'Move below: after board session s4',
    });
  });

  it('are no target for an unpinned card', () => {
    expect(Object.keys(offered(BOARD, 'P3'))).not.toContain('PinA');
    expect(Object.keys(offered(BOARD, 'P3'))).not.toContain('logs');
  });
});

it('offers nothing for a card the sections do not show', () => {
  expect(offered(BOARD, 'gone')).toEqual({});
});

describe('the targets across Hosts', () => {
  /**
   * Host a has its Bench line at 4 and host b at 6. Above the lines: a1 2, b1 25, a2 3, b2 5. On the Bench: a-b 5, a-b2 7, b-b 8.
   * The Pinned cards are a-pin 1 and b-pin 2.
   */
  const hosts: ReadonlyMap<string, HostPlace> = new Map([
    ['a', { keyed: true, lineKey: key('4') }],
    ['b', { keyed: true, lineKey: key('6') }],
  ]);
  const board = (): OneListSection[] => {
    const list = (id: OneListSection['id'], rows: [string, HostScreenRow][]): OneListSection => ({
      id,
      title: id,
      rows: rows.map(([hostId, row], index) => ({ hostId: row.kind === 'bench' ? null : hostId, row, index })),
    });
    return [
      list('pinned', [['a', topic('a-pin', 'pinned', '1')], ['b', topic('b-pin', 'pinned', '2')]]),
      list('unbenched', [['a', topic('a1', 'unbenched', '2')], ['b', topic('b1', 'unbenched', '25')], ['a', topic('a2', 'unbenched', '3')], ['b', topic('b2', 'unbenched', '5')]]),
      list('bench', [
        ['', { kind: 'bench', opened: true }],
        ['a', topic('a-b', 'bench', '5')],
        ['a', topic('a-b2', 'bench', '7')],
        ['b', topic('b-b', 'bench', '8')],
      ]),
    ];
  };

  /** Where each target puts the card: its side and its key, with what the key must lie between. */
  function puts(picked: string, hostId: string): Record<string, { side: string; key: string; pastLine: boolean }> {
    const { rows } = moveTargets(board(), { hostId, card: { kind: 'topic', id: picked as TopicId } }, hosts);
    const out: Record<string, { side: string; key: string; pastLine: boolean }> = {};
    for (const [listed, target] of rows) if (target.kind === 'put') out[name(listed.row)] = { side: target.side, key: target.key, pastLine: target.pastLine };
    return out;
  }
  const between = (lower: string | null, upper: string | null, made: { key: string } | undefined) => {
    expect(made).toBeDefined();
    if (lower !== null) expect(made!.key > lower).toBe(true);
    if (upper !== null) expect(made!.key < upper).toBe(true);
  };

  it('puts a card of one Host next to a card of another, at a key between the two cards it would stand between', () => {
    const targets = puts('a1', 'a');

    between('25', '3', targets['b1']);
    expect(targets['b1']).toMatchObject({ side: 'after', pastLine: false });
    between('3', '4', targets['a2']);
  });

  it('puts a card above its own Host line, never past it: the Host would bench it', () => {
    // After b2 (5), host a's line (4) is below the lower neighbour: no key fits.
    expect(puts('a1', 'a')['b2']).toBeUndefined();
  });

  it('puts a benched card between the Bench cards of the Hosts, past the line of its own Host', () => {
    const targets = puts('a-b2', 'a');

    between('4', '5', targets['a-b']);
    expect(targets['a-b']).toMatchObject({ side: 'before', pastLine: true });
    between('8', null, targets['b-b'] ?? undefined);
    expect(targets['b-b']).toMatchObject({ side: 'after', pastLine: true });
  });

  it('puts a benched card above the line when it goes next to a card above it, below that card and the line', () => {
    const targets = puts('a-b2', 'a');

    between(null, '2', targets['a1']);
    expect(targets['a1']).toMatchObject({ side: 'before', pastLine: false });
    between('3', '4', targets['b2']);
  });

  it('has no target between the cards of a Host that would put the card on the wrong side of its line', () => {
    // b's card a-b at 5 lies past b's line (6) on screen only because the lists are per Host: from b, nothing goes before a-b.
    expect(puts('b-b', 'b')['a-b']).toBeUndefined();
  });

  it('has no Bench target for a card of a keyed Host that has no line key: every card of that Host is above its line', () => {
    const noLine: ReadonlyMap<string, HostPlace> = new Map([['a', { keyed: true }], ['b', { keyed: true, lineKey: key('6') }]]);
    const { rows } = moveTargets(board(), { hostId: 'a', card: { kind: 'topic', id: 'a1' as TopicId } }, noLine);
    const named = [...rows].filter(([, target]) => target.kind === 'put').map(([listed]) => name(listed.row));

    expect(named).toEqual(expect.arrayContaining(['a2', 'b1']));
    expect(named).not.toEqual(expect.arrayContaining(['a-b']));
    expect(named).not.toContain('b-b');
  });

  it('puts a Pinned card among all Pinned cards with no line in the way', () => {
    const targets = puts('a-pin', 'a');

    expect(Object.keys(targets)).toEqual(['b-pin']);
    between('2', null, targets['b-pin']);
  });

  it('still offers the Bench row, for the picked card on its own Host', () => {
    const { rows } = moveTargets(board(), { hostId: 'b', card: { kind: 'topic', id: 'b1' as TopicId } }, hosts);
    const line = [...rows].find(([listed]) => listed.row.kind === 'bench');

    expect(line?.[1]).toEqual({ kind: 'order', action: 'bench' });
  });

  it('has no target between two cards that have one key, which no key can part', () => {
    const tied: OneListSection[] = [
      section('unbenched', [topic('x', 'unbenched', '3'), topic('y', 'unbenched', '3'), topic('z', 'unbenched', '4')], 'a'),
    ];
    const { rows } = moveTargets(tied, { hostId: 'a', card: { kind: 'topic', id: 'z' as TopicId } }, hosts);

    // Before y is between x (3) and y (3): no key. Before x has nothing below it: a key.
    expect([...rows].map(([listed, target]) => [name(listed.row), target.kind])).toEqual([['x', 'put']]);
  });

  it('keeps a card of a Host with no keys among the cards of its own Host, and gives no target to its cards from a keyed Host', () => {
    const mixed: OneListSection[] = [{
      id: 'unbenched',
      title: 'unbenched',
      rows: [
        { hostId: 'a', row: topic('a1', 'unbenched', '2'), index: 0 },
        { hostId: 'old', row: topic('o1', 'unbenched'), index: 0 },
        { hostId: 'old', row: topic('o2', 'unbenched'), index: 1 },
      ],
    }];
    const places: ReadonlyMap<string, HostPlace> = new Map([['a', { keyed: true }], ['old', { keyed: false }]]);

    expect(offered(mixed, 'o2', places, 'old')).toEqual({ o1: 'Move above: before topic o1' });
    expect(offered(mixed, 'a1', places, 'a')).toEqual({});
  });
});
