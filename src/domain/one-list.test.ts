import type { SessionId, TopicId } from '@/topics/environment';
import { parseSortKey } from '@/topics/sort-key';
import type { CardSection } from '@/topics/topic-action';

import type { HostScreenRow, HostScreenSection } from './host-screen';
import { noTopicEntries, oneList, sessionEntries, sessionsList, type HostBoard, type OneListSection } from './one-list';
import { freeze } from './session-order';

const key = (text: string) => parseSortKey(text)!;

const topic = (id: string, section: CardSection, sortKey?: string): HostScreenRow =>
  ({ kind: 'topic', id: id as TopicId, label: id, section, pinned: section === 'pinned', ...(sortKey === undefined ? {} : { sortKey: key(sortKey) }) }) as HostScreenRow;

const section = (id: HostScreenSection['id'], rows: HostScreenRow[]): HostScreenSection => ({ id, title: id, rows });

interface Cards {
  pinned?: HostScreenRow[];
  unbenched?: HostScreenRow[];
  bench?: HostScreenRow[];
  noTopic?: number;
}

function board(hostId: string, cards: Cards, keyed = true, extra: Partial<HostBoard> = {}): HostBoard {
  const noTopic: HostScreenRow[] = Array.from({ length: cards.noTopic ?? 0 }, (_, at) =>
    ({ kind: 'session', name: `${hostId}-s${at}`, windowCount: undefined, topicLabel: null }));
  return {
    hostId,
    name: hostId.toUpperCase(),
    tab: 'board',
    keyed,
    sections: [
      section('pinned', cards.pinned ?? []),
      section('unbenched', cards.unbenched ?? []),
      section('bench', cards.bench === undefined ? [] : [{ kind: 'bench', opened: true }, ...cards.bench]),
      section('no-topic', noTopic.length === 0 ? [] : [{ kind: 'no-topic', count: noTopic.length, opened: true }, ...noTopic]),
    ].filter((each) => each.rows.length > 0),
    ...extra,
  };
}

const NONE = new Set<'bench' | 'no-topic'>();
const names = (list: OneListSection[], id: OneListSection['id']): string[] =>
  list.find((each) => each.id === id)?.rows.map(({ hostId, row }) => (row.kind === 'topic' ? `${hostId}:${row.id}` : row.kind === 'session' ? row.name : row.kind)) ?? [];

describe('one list of the cards of every Host', () => {
  const a = board('a', { pinned: [topic('a-pin', 'pinned', '2')], unbenched: [topic('a1', 'unbenched', '3'), topic('a2', 'unbenched', '6')], bench: [topic('a-b', 'bench', '9')] });
  const b = board('b', { pinned: [topic('b-pin', 'pinned', '1')], unbenched: [topic('b1', 'unbenched', '4'), topic('b2', 'unbenched', '7')], bench: [topic('b-b', 'bench', '8')] });

  it('sorts each group by key across Hosts', () => {
    const list = oneList([a, b], new Set(['bench']));

    expect(names(list, 'pinned')).toEqual(['b:b-pin', 'a:a-pin']);
    expect(names(list, 'unbenched')).toEqual(['a:a1', 'b:b1', 'a:a2', 'b:b2']);
    expect(names(list, 'bench')).toEqual(['bench', 'b:b-b', 'a:a-b']);
  });

  it('puts the Pinned cards first, then the cards above the line, one Bench row, and No Topic last', () => {
    const withNoTopic = [board('a', { pinned: [topic('p', 'pinned', '1')], unbenched: [topic('u', 'unbenched', '2')], bench: [topic('z', 'bench', '3')], noTopic: 2 }), b];

    expect(oneList(withNoTopic, new Set()).map((each) => each.id)).toEqual(['pinned', 'unbenched', 'bench', 'no-topic']);
  });

  it('draws one Bench row, closed or opened, and the benched cards of every Host only behind it when opened', () => {
    const closed = oneList([a, b], NONE);
    expect(names(closed, 'bench')).toEqual(['bench']);
    expect(closed.find((each) => each.id === 'bench')!.rows[0]).toMatchObject({ hostId: null, row: { kind: 'bench', opened: false } });
    expect(names(oneList([a, b], new Set(['bench'])), 'bench')).toHaveLength(3);
  });

  it('breaks a tie of keys by Host id, then by card id', () => {
    const tied = [
      board('b', { unbenched: [topic('x', 'unbenched', '5')] }),
      board('a', { unbenched: [topic('y', 'unbenched', '5'), topic('x', 'unbenched', '5')] }),
    ];

    expect(names(oneList(tied, NONE), 'unbenched')).toEqual(['a:x', 'a:y', 'b:x']);
  });

  it('compares keys byte by byte, so a capital sorts before a small letter', () => {
    const mixed = [board('a', { unbenched: [topic('lower', 'unbenched', 'a'), topic('upper', 'unbenched', 'B'), topic('digit', 'unbenched', '9')] })];

    expect(names(oneList(mixed, NONE), 'unbenched')).toEqual(['a:digit', 'a:upper', 'a:lower']);
  });

  it('keeps the order of a Host as it came when the keys are in order', () => {
    const only = [board('a', { unbenched: [topic('one', 'unbenched', '2'), topic('two', 'unbenched', '5'), topic('three', 'unbenched', '8')] })];

    expect(names(oneList(only, NONE), 'unbenched')).toEqual(['a:one', 'a:two', 'a:three']);
  });
});

describe('a Host with no keys', () => {
  const keyed = board('k', { pinned: [topic('k-pin', 'pinned', '5')], unbenched: [topic('k1', 'unbenched', '5')], bench: [topic('k-b', 'bench', '5')] });
  const old = board('old', {
    pinned: [topic('o-pin2', 'pinned'), topic('o-pin1', 'pinned')],
    unbenched: [topic('o2', 'unbenched'), topic('o1', 'unbenched')],
    bench: [topic('o-b', 'bench')],
  }, false);

  it('is one block at the end of each group, in its own order, whatever the Hosts before it', () => {
    const list = oneList([old, keyed], new Set(['bench']));

    expect(names(list, 'pinned')).toEqual(['k:k-pin', 'old:o-pin2', 'old:o-pin1']);
    expect(names(list, 'unbenched')).toEqual(['k:k1', 'old:o2', 'old:o1']);
    expect(names(list, 'bench')).toEqual(['bench', 'k:k-b', 'old:o-b']);
  });

  it('is the same for a Host that has sent no key yet: it is not keyed', () => {
    const unknown = board('u', { unbenched: [topic('u1', 'unbenched')] }, false);

    expect(names(oneList([unknown, keyed], NONE), 'unbenched')).toEqual(['k:k1', 'u:u1']);
  });

  it('keeps the blocks of two such Hosts apart, in the order of the Hosts', () => {
    const other = board('other', { unbenched: [topic('x', 'unbenched')] }, false);

    expect(names(oneList([old, other], NONE), 'unbenched')).toEqual(['old:o2', 'old:o1', 'other:x']);
  });
});

describe('No Topic', () => {
  it('is one row with the Sessions of every Host in it, listed behind it when opened', () => {
    const hosts = [board('a', { unbenched: [topic('a1', 'unbenched', '1')], noTopic: 1 }), board('b', { noTopic: 2 })];

    expect(names(oneList(hosts, NONE), 'no-topic')).toEqual(['no-topic']);
    expect(oneList(hosts, NONE).find((each) => each.id === 'no-topic')!.rows[0]).toMatchObject({ row: { kind: 'no-topic', count: 3, opened: false } });
    expect(names(oneList(hosts, new Set(['no-topic'])), 'no-topic')).toEqual(['no-topic', 'a-s0', 'b-s0', 'b-s1']);
  });
});

describe('No Topic Sessions of more than one Host', () => {
  const sessionRows = (list: OneListSection[]) => list.find((each) => each.id === 'no-topic')!.rows.flatMap(({ row }) => (row.kind === 'session' ? [row] : []));

  it('name their Host, so two Sessions of one name differ', () => {
    const hosts = [board('a', { noTopic: 1 }), board('b', { noTopic: 1 })];

    expect(sessionRows(oneList(hosts, new Set(['no-topic']))).map((row) => row.hostName)).toEqual(['A', 'B']);
  });

  it('do not name the one Host that is shown', () => {
    expect(sessionRows(oneList([board('a', { noTopic: 1 })], new Set(['no-topic'])))[0]!.hostName).toBeUndefined();
  });
});

describe('what a Host that has no Board says', () => {
  const sessions: HostBoard = {
    hostId: 'old',
    name: 'Old Mac',
    tab: 'sessions',
    keyed: false,
    sections: [{ id: 'sessions', title: null, rows: [{ kind: 'note', text: 'Topics are unavailable on Old Mac: too old' }, { kind: 'session', name: 'work', windowCount: 1, topicLabel: null }] }],
  };

  it('lists its Sessions under its name, after the Board', () => {
    const list = oneList([board('a', { unbenched: [topic('a1', 'unbenched', '1')] }), sessions], NONE);

    expect(list.map((each) => each.id)).toEqual(['unbenched', 'sessions']);
    expect(list[1]).toMatchObject({ title: 'Old Mac' });
    expect(list[1]!.rows.map(({ hostId }) => hostId)).toEqual(['old', 'old']);
  });

  it('says there are no Topics once, when every Host that answered has none', () => {
    const empty = (id: string): HostBoard => ({ hostId: id, name: id, tab: 'board', keyed: false, sections: [section('unbenched', [{ kind: 'note', text: 'No Topics yet.' }])] });

    const list = oneList([empty('a'), empty('b')], NONE);

    expect(list).toHaveLength(1);
    expect(list[0]!.rows).toHaveLength(1);
    expect(list[0]!.rows[0]!.row).toEqual({ kind: 'note', text: 'No Topics yet.' });
  });

  it('says nothing while no Host has answered', () => {
    const waiting: HostBoard = { hostId: 'a', name: 'A', tab: 'board', keyed: false, sections: [] };

    expect(oneList([waiting], NONE)).toEqual([]);
  });
});

describe('a Board Session in the list', () => {
  it('sorts by its key like a Topic does', () => {
    const live: HostScreenRow = { kind: 'board-session', card: { kind: 'live-session', session: '$9' as SessionId }, name: 'docs', mark: null, pinned: false, section: 'unbenched', sortKey: key('2') };
    const list = oneList([board('a', { unbenched: [topic('t', 'unbenched', '3'), live] })], NONE);

    expect(list[0]!.rows.map(({ row }) => row.kind)).toEqual(['board-session', 'topic']);
  });
});

const live = (name: string, activity?: number): HostScreenRow =>
  ({ kind: 'session', name, windowCount: undefined, topicLabel: null, ...(activity === undefined ? {} : { activity }) });

const withNoTopic = (hostId: string, rows: HostScreenRow[]): HostBoard => ({
  hostId,
  name: hostId.toUpperCase(),
  tab: 'board',
  keyed: true,
  sections: [section('no-topic', [{ kind: 'no-topic', count: rows.length, opened: true }, ...rows])],
});

describe('the Sessions of the open No Topic row', () => {
  const hosts = [withNoTopic('a', [live('a-old', 10), live('a-new', 40)]), withNoTopic('b', [live('b-mid', 25)])];
  const listed = (list: OneListSection[]) => names(list, 'no-topic').slice(1);

  it('are one list of all Hosts by activity, the most recent first', () => {
    expect(listed(oneList(hosts, new Set(['no-topic'])))).toEqual(['a-new', 'b-mid', 'a-old']);
  });

  it('keep their order while the activity changes, with a new Session at the end', () => {
    const order = freeze(null, noTopicEntries(hosts), ['a', 'b']);
    const later = [withNoTopic('a', [live('a-old', 99), live('a-new', 40), live('a-fresh', 100)]), hosts[1]!];

    expect(listed(oneList(later, new Set(['no-topic']), order))).toEqual(['a-new', 'b-mid', 'a-old', 'a-fresh']);
  });
});

describe('the Sessions view as one list', () => {
  const host = (hostId: string, rows: HostScreenRow[], extra: Partial<HostBoard> = {}): HostBoard =>
    ({ hostId, name: hostId.toUpperCase(), tab: 'sessions', keyed: false, sections: [section('sessions', rows)], ...extra });
  const listed = (list: OneListSection[]) => list.flatMap((each) => each.rows.map(({ hostId, row }) => (row.kind === 'session' ? `${hostId}:${row.name}` : row.kind)));

  it('lists the Sessions of every Host by activity, with no header for a Host', () => {
    const list = sessionsList([host('a', [live('one', 10), live('two', 30)]), host('b', [live('three', 20)])], null);

    expect(listed(list)).toEqual(['a:two', 'b:three', 'a:one']);
    expect(list.every((each) => each.title === null)).toBe(true);
  });

  it('names the Host of each Session when more than one Host is on', () => {
    const rows = (boards: HostBoard[]) => sessionsList(boards, null).flatMap((each) => each.rows.flatMap(({ row }) => (row.kind === 'session' ? [row.hostName] : [])));

    expect(rows([host('a', [live('one', 1)]), host('b', [live('two', 2)])])).toEqual(['B', 'A']);
    expect(rows([host('a', [live('one', 1)])])).toEqual([undefined]);
  });

  it('takes no Session from a Host drawn for the Board view', () => {
    const topicsOnly = host('b', [live('hidden', 99)], { tab: 'board' });

    expect(listed(sessionsList([host('a', [live('one', 1)]), topicsOnly], null))).toEqual(['a:one']);
  });

  it('puts what a Host says about its Board first, and the empty note of a Host in none', () => {
    const old = host('old', [{ kind: 'note', text: 'Topics are unavailable on Old Mac: too old' }, { kind: 'note', text: 'No Sessions on this Host.' }]);

    expect(listed(sessionsList([host('a', [live('one', 1)]), old], null))).toEqual(['note', 'a:one']);
  });

  it('says once that there are no Sessions when every Host that answered has none', () => {
    const empty = (id: string) => host(id, [{ kind: 'note', text: 'No Sessions on this Host.' }]);

    expect(sessionsList([empty('a'), empty('b')], null).flatMap((each) => each.rows.map(({ row }) => row))).toEqual([{ kind: 'note', text: 'No Sessions.' }]);
    expect(sessionsList([host('a', [], { sections: [] })], null)).toEqual([]);
  });

  it('keeps the order that was settled while a Session is busy, and lets a gone Session leave', () => {
    const boards = [host('a', [live('one', 10), live('two', 30)]), host('b', [live('three', 20)])];
    const order = freeze(null, sessionEntries(boards), ['a', 'b']);
    const later = [host('a', [live('one', 99), live('two', 30)]), host('b', [])];

    expect(listed(sessionsList(later, order))).toEqual(['a:two', 'a:one']);
  });
});

describe('a renamed Session', () => {
  it('keeps its place in the order, as its tmux id names it', () => {
    const named = (name: string): HostScreenRow => ({ kind: 'session', name, windowCount: undefined, topicLabel: null, activity: 5, onHost: { id: '$1' as SessionId, place: 'no-card' } });
    const other: HostScreenRow = { kind: 'session', name: 'other', windowCount: undefined, topicLabel: null, activity: 1, onHost: { id: '$2' as SessionId, place: 'no-card' } };
    const at = (rows: HostScreenRow[]) => ({ hostId: 'a', name: 'A', tab: 'sessions', keyed: false, sections: [section('sessions', rows)] }) as HostBoard;
    const order = freeze(null, sessionEntries([at([named('ship'), other])]), ['a']);

    const list = sessionsList([at([other, named('web')])], order);

    expect(list[0]!.rows.map(({ row }) => (row.kind === 'session' ? row.name : row.kind))).toEqual(['web', 'other']);
  });
});
