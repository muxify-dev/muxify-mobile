import type { LastOpened } from '@/storage/records';
import type { TopicId } from '@/topics/environment';

import type { HostScreenRow, HostScreenSection } from './host-screen';
import { lastOpenedLabel, lastOpenedRow } from './last-opened';
import type { HostBoard } from './one-list';

const topic = (id: string) => ({ kind: 'topic', id: id as TopicId, label: id }) as HostScreenRow;
const card = (name: string) => ({ kind: 'board-session', name }) as HostScreenRow;
const session = (name: string) => ({ kind: 'session', name }) as HostScreenRow;
const bench = (opened: boolean): HostScreenRow => ({ kind: 'bench', opened });
const noTopic = (opened: boolean): HostScreenRow => ({ kind: 'no-topic', count: 1, opened });

const host = (hostId: string, sections: Partial<Record<HostScreenSection['id'], HostScreenRow[]>>, tab: HostBoard['tab'] = 'board'): HostBoard => ({
  hostId, name: hostId, tab, keyed: true,
  sections: Object.entries(sections).map(([id, rows]) => ({ id: id as HostScreenSection['id'], title: id, rows })),
});

const inTopic = (topicId: string, name: string, hostId = 'a'): LastOpened => ({ hostId, owner: { kind: 'topic', topicId }, session: name, at: '2026-12-19T10:00:00.000Z' });
const inSession = (name: string, hostId = 'a'): LastOpened => ({ hostId, owner: { kind: 'session', session: name }, session: name, at: '2026-12-19T10:00:00.000Z' });

describe('the row that Home marks as the Last Opened', () => {
  const board = host('a', {
    pinned: [topic('pinned')],
    unbenched: [topic('ship'), card('main')],
    bench: [bench(true), topic('later'), card('parked')],
    'no-topic': [noTopic(true), session('scratch')],
  });
  const other = host('b', { unbenched: [topic('ship'), card('main')], 'no-topic': [noTopic(true), session('scratch')] });

  it('is the Topic card on the Host of the record only', () => {
    const marks = lastOpenedRow([board, other], inTopic('ship', 'work'));

    expect(marks('a', topic('ship'))).toBe(true);
    expect(marks('b', topic('ship'))).toBe(false);
    expect(marks('a', topic('pinned'))).toBe(false);
    expect(marks('a', card('main'))).toBe(false);
  });

  it('is the card of a Board Session, by its Session', () => {
    const marks = lastOpenedRow([board, other], inSession('main'));

    expect(marks('a', card('main'))).toBe(true);
    expect(marks('b', card('main'))).toBe(false);
  });

  it.each([
    ['a benched Topic', inTopic('later', 'work'), topic('later')],
    ['a benched Board Session', inSession('parked'), card('parked')],
  ])('is the closed Bench row over %s, and the card while the Bench is open', (_, opened, row) => {
    const marks = lastOpenedRow([board], opened);

    expect(marks(null, bench(false))).toBe(true);
    expect(marks(null, bench(true))).toBe(false);
    expect(marks(null, noTopic(false))).toBe(false);
    expect(marks('a', row)).toBe(true);
  });

  it('is the closed No Topic row over a Session in no Topic, and the Session row while it is open', () => {
    const marks = lastOpenedRow([board], inSession('scratch'));

    expect(marks(null, noTopic(false))).toBe(true);
    expect(marks(null, noTopic(true))).toBe(false);
    expect(marks(null, bench(false))).toBe(false);
    expect(marks('a', session('scratch'))).toBe(true);
  });

  it('is the row of the Session where the Host lists its Sessions, also when the Session was opened in a Topic', () => {
    const marks = lastOpenedRow([host('a', { sessions: [session('work'), session('play')] }, 'sessions')], inTopic('ship', 'work'));

    expect(marks('a', session('work'))).toBe(true);
    expect(marks('a', session('play'))).toBe(false);
  });

  it.each([
    ['a card that the Host lists no more', inTopic('gone', 'gone')],
    ['a Host that Home does not show', inTopic('ship', 'work', 'c')],
    ['no record', null],
  ])('is none for %s', (_, opened) => {
    const marks = lastOpenedRow([board, other], opened);

    for (const row of [...board.sections, ...other.sections].flatMap((section) => section.rows)) {
      expect([marks('a', row), marks('b', row)]).toEqual([false, false]);
    }
    expect([marks(null, bench(false)), marks(null, noTopic(false))]).toEqual([false, false]);
  });
});

it('adds "Last opened" to the label of the marked row only', () => {
  expect(lastOpenedLabel('Topic Ship, on Mac', true)).toBe('Topic Ship, on Mac, Last opened');
  expect(lastOpenedLabel('Topic Ship', false)).toBe('Topic Ship');
});
