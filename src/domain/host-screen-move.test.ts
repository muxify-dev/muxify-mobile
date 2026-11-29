import type { BoardCard } from '@/topics/board-card';
import type { BoardSessionId, SessionId, TopicId } from '@/topics/environment';
import type { CardSection } from '@/topics/topic-action';
import type { DropAnchor } from '@/topics/topic-drop';

import type { HostScreenRow, HostScreenSection } from './host-screen';
import { moveTargetLabel, moveTargets, type MoveTarget } from './host-screen-move';

const topic = (id: string, section: CardSection, pinned = section === 'pinned'): HostScreenRow =>
  ({ kind: 'topic', id: id as TopicId, label: id, section, pinned }) as HostScreenRow;
const live = (name: string, session: string, section: CardSection): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'live-session', session: session as SessionId }, name, mark: null, pinned: section === 'pinned', section });
const dormant = (name: string, id: string, section: CardSection): HostScreenRow =>
  ({ kind: 'board-session', card: { kind: 'dormant-session', id: id as BoardSessionId }, name, mark: null, pinned: section === 'pinned', section });
const section = (id: HostScreenSection['id'], rows: HostScreenRow[]): HostScreenSection => ({
  id,
  title: id,
  rows,
});

/**
 * PinA, PinB and the Dormant Board Session logs are Pinned. Above the Bench
 * line are P1, P3, the live Board Session docs and the Dormant Board Session
 * notes. The Bench has B1, a card this phone does not know, and B2.
 */
const BOARD: HostScreenSection[] = [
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
  const { drop } = target;
  switch (drop.kind) {
    case 'place':
      return `${drop.side} ${anchorName(drop.anchor)}`;
    case 'trade':
      return `trade with ${anchorName(drop.with)}`;
  }
}

/** Each row's button and the command it sends, as the user of the Host Screen meets them. */
function offered(sections: HostScreenSection[], picked: string | BoardCard): Record<string, string> {
  const card: BoardCard = typeof picked === 'string' ? { kind: 'topic', id: picked as TopicId } : picked;
  const { rows } = moveTargets(sections, card);
  const out: Record<string, string> = {};
  for (const [row, target] of rows) out[name(row)] = `${moveTargetLabel(target)}: ${command(target)}`;
  return out;
}

describe('the targets for a Benched card', () => {
  it('moves it above or below the cards of the Bench, Trades with the cards above the line, and Unbenches on the line', () => {
    expect(offered(BOARD, 'B2')).toEqual({
      B1: 'Move above: before topic B1',
      P1: 'Trade: trade with topic P1',
      P3: 'Trade: trade with topic P3',
      docs: 'Trade: trade with session $9',
      notes: 'Trade: trade with board session s1',
      bench: 'Unbench: unbench',
    });
  });

  it('moves the top card below each card under it', () => {
    expect(offered(BOARD, 'B1')).toMatchObject({ B2: 'Move below: after topic B2' });
  });
});

describe('the targets for a card above the Bench line', () => {
  it('moves it next to the cards above the line, Trades across it, and Benches on the line', () => {
    expect(offered(BOARD, 'P1')).toEqual({
      P3: 'Move below: after topic P3',
      docs: 'Move below: after session $9',
      notes: 'Move below: after board session s1',
      B1: 'Trade: trade with topic B1',
      B2: 'Trade: trade with topic B2',
      bench: 'Bench: bench',
    });
  });

  it('has no Bench target when there is no Bench line row, since no card is below the line', () => {
    const none = [BOARD[0]!, BOARD[1]!];
    expect(Object.values(offered(none, 'P1')).join()).not.toContain('Bench');
  });
});

describe('the targets for a Board Session card', () => {
  it('moves a live one among the cards above the line, Trades across it, and offers the Bench', () => {
    expect(offered(BOARD, { kind: 'live-session', session: '$9' as SessionId })).toEqual({
      P1: 'Move above: before topic P1',
      P3: 'Move above: before topic P3',
      notes: 'Move below: after board session s1',
      B1: 'Trade: trade with topic B1',
      B2: 'Trade: trade with topic B2',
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
