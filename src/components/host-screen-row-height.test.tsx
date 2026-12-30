import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CHROME } from '@/constants/app-theme';
import type { HostScreenRow } from '@/domain/host-screen';
import type { BoardSessionId, SessionId, TopicId } from '@/topics/environment';
import type { TopicDetail } from '@/topics/topic-detail';

import { ROW_FIELDS, rowHeight } from './host-screen-row-height';
import { HostScreenRowView } from './host-screen-row-view';

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: {}, DENSE_ROW_TEXT: {} }));
jest.mock('@/components/topic-marks', () => ({ MarkImage: () => null }));

type Kind = HostScreenRow['kind'];

const topicId = 't1' as TopicId;
const bench = { kind: 'bench', opened: false } as const;
const seed: TopicDetail = { id: topicId, label: 'Ship', note: null, state: 'live', sessions: [], agentPanes: [] };

/** One row of each kind that draws its fewest lines. */
const BASE: { [K in Kind]: Extract<HostScreenRow, { kind: K }> } = {
  session: { kind: 'session', name: 'api', windowCount: undefined, topicLabel: null },
  note: { kind: 'note', text: 'Nothing here' },
  topic: { kind: 'topic', id: topicId, label: 'Ship', note: null, mark: null, pinned: false, section: 'unbenched', dimmed: false, seed },
  'board-session': { kind: 'board-session', card: { kind: 'live-session', session: '$1' as SessionId }, name: 'docs', mark: null, pinned: false, section: 'unbenched' },
  bench,
  'unknown-card': { kind: 'unknown-card', text: 'Card' },
  'no-topic': { kind: 'no-topic', count: 1, opened: false },
};

/** Another value for each field that is not an identity, as a push could bring it. */
const OTHER: { [K in Kind]: { [F in keyof Extract<HostScreenRow, { kind: K }>]?: Extract<HostScreenRow, { kind: K }>[F] } } = {
  session: { windowCount: 2, topicLabel: 'Ship', hostName: 'Studio Mac', onHost: { id: '$1' as SessionId, name: 'api' } as never, activity: 1 },
  note: { text: 'Something else' },
  topic: { label: 'Renamed', note: 'A note', mark: 'unread', pinned: true, section: 'pinned', dimmed: true, seed: { ...seed, label: 'Renamed' } },
  'board-session': { card: { kind: 'dormant-session', id: 'b1' as BoardSessionId }, name: 'renamed', mark: 'done', pinned: true, section: 'pinned' },
  bench: { opened: true },
  'unknown-card': { text: 'Other card' },
  'no-topic': { count: 2, opened: true },
};

/** Fields that can wrap one line into two: the table says they change the height, a mock cannot draw the wrap. */
const WRAPS = new Set(['note.text', 'unknown-card.text', 'topic.label', 'board-session.name']);

const noActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: () => {} };
const lines = (row: HostScreenRow) => {
  let view!: ReactTestRenderer;
  act(() => { view = create(<HostScreenRowView row={row} palette={CHROME} actions={noActions} />); });
  const count = view.root.findAllByType('Text' as never).length;
  act(() => view.unmount());
  return count;
};

const fields = Object.entries(ROW_FIELDS).flatMap(([kind, table]) =>
  Object.entries(table).filter(([, how]) => how !== 'identity').map(([field, how]) => ({ kind: kind as Kind, field, how })));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the height of a row', () => {
  it.each(fields)('knows another value for $kind.$field', ({ kind, field }) => {
    expect(Object.keys(OTHER[kind])).toContain(field);
  });

  it.each(fields.filter(({ how }) => how === 'content'))('is not changed by $kind.$field, which draws no line of its own', ({ kind, field }) => {
    const changed = { ...BASE[kind], [field]: (OTHER[kind] as Record<string, unknown>)[field] } as HostScreenRow;
    expect(rowHeight(changed)).toBe(rowHeight(BASE[kind]));
    expect(lines(changed)).toBe(lines(BASE[kind]));
  });

  it.each(fields.filter(({ how }) => how === 'height'))('is changed by $kind.$field, which can add a line', ({ kind, field }) => {
    const changed = { ...BASE[kind], [field]: (OTHER[kind] as Record<string, unknown>)[field] } as HostScreenRow;
    expect(rowHeight(changed)).not.toBe(rowHeight(BASE[kind]));
    if (!WRAPS.has(`${kind}.${field}`)) expect(lines(changed)).toBeGreaterThan(lines(BASE[kind]));
  });
});

describe('the room of a mark', () => {
  const withMark = (kind: 'topic' | 'board-session', mark: 'blocked' | null) => ({ ...BASE[kind], mark }) as HostScreenRow;
  const slots = (row: HostScreenRow) => {
    let view!: ReactTestRenderer;
    act(() => { view = create(<HostScreenRowView row={row} palette={CHROME} actions={noActions} />); });
    const found = view.root.findAllByType('ZStack' as never).map((node) => node.props.modifiers);
    act(() => view.unmount());
    return found;
  };

  it.each(['topic', 'board-session'] as const)('is kept by a %s row with no mark, so a mark cannot change the width of its label', (kind) => {
    const bare = slots(withMark(kind, null));
    expect(bare).toHaveLength(1);
    expect(bare[0]).toEqual([{ name: 'frame', value: { width: 24, height: 24 } }]);
    expect(slots(withMark(kind, 'blocked'))).toEqual(bare);
  });
});

it('offers the failed order on the affected Topic while the Topic can still open', () => {
  jest.useFakeTimers();
  const retry = jest.fn();
  const open = jest.fn();
  const event = {
    kind: 'event', key: 'pin', title: 'Could not Pin', at: 1,
    close: { by: 'x', onClose: jest.fn(), actions: [{ id: 'try-again', label: 'Try again', onPress: retry }] },
  } as const;
  let view!: ReactTestRenderer;
  const row = (busy: boolean) => <HostScreenRowView row={BASE.topic} palette={CHROME}
    actions={{ ...noActions, onOpenTopic: open, eventFor: () => busy ? undefined : event, isBusy: (id) => busy && id === topicId }} />;
  act(() => { view = create(row(false)); });
  const button = (label: string) => view.root.findAllByType('Button' as never).find((b) =>
    b.props.modifiers?.some((m: { value: string }) => m.value === label));
  const press = button('Could not Pin · Try again')!.props.onPress;
  act(() => { press(); press(); });
  expect(retry).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  act(() => button('Topic Ship')!.props.onPress());
  expect(open).toHaveBeenCalledWith(BASE.topic);
  const words = () => view.root.findAllByType('Text' as never).map((text) => text.props.children);
  act(() => { jest.advanceTimersByTime(999); });
  expect(words()).toContain('Trying again…');
  act(() => { jest.advanceTimersByTime(1); });
  expect(button('Could not Pin · Try again')).toBeDefined();
  act(() => { button('Could not Pin · Try again')!.props.onPress(); view.update(row(true)); });
  act(() => { jest.advanceTimersByTime(7999); });
  expect(words()).toContain('Trying again…');
  act(() => { jest.advanceTimersByTime(1); });
  expect(words()).toContain('Still trying…');
  act(() => view.update(row(false)));
  expect(words()).not.toContain('Still trying…');
  act(() => view.unmount());
  jest.useRealTimers();
});
