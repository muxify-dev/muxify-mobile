import type { Card, EnvironmentSnapshot, SessionId } from './environment';
import { CARD_SESSION_ACTIONS, sessionActionGroups, sessionActions, sessionOnHost, WINDOW_ACTIONS, type SessionPlace } from './session-action';

const SESSION = '$3' as SessionId;
const card: Card = { kind: 'session', mark: null, sessions: [SESSION] };
const snapshot = (where: Partial<Pick<EnvironmentSnapshot, 'pinned'>> & { above?: Card[]; below?: Card[] }): EnvironmentSnapshot => ({
  sidebar: null,
  sessions: [],
  pinned: where.pinned ?? [],
  unpinned: { above: where.above ?? [], below: where.below ?? [] },
  no_topic: [],
});

it('finds where the Host has a Session: its Topic, or the section of its Board Session card', () => {
  const place = (shown: EnvironmentSnapshot, topic: string | null = null) => sessionOnHost(shown, { id: SESSION, topic: topic as never }).place;
  expect(place(snapshot({}), 't1')).toBe('topic');
  expect(place(snapshot({}))).toBe('no-card');
  expect(place(snapshot({ pinned: [card] }))).toBe('pinned');
  expect(place(snapshot({ above: [card] }))).toBe('unbenched');
});

it.each<[SessionPlace, string[][]]>([
  ['topic', [['rename-session', 'move-to-topic'], ['remove-from-topic'], ['kill-session']]],
  ['no-card', [['rename-session', 'move-to-topic'], ['unbench'], ['kill-session']]],
  ['unbenched', [['rename-session', 'move-to-topic'], ['bench'], ['kill-session']]],
  // A Pinned Board Session is Unpinned before it is Benched, so it has no Bench.
  ['pinned', [['rename-session', 'move-to-topic'], ['kill-session']]],
])('gives a Session that is %s the Action of its place between the edits and Kill', (place, groups) => {
  expect(sessionActionGroups({ id: SESSION, place })).toEqual(groups);
  expect(sessionActions({ id: SESSION, place })).toEqual(groups.flat());
});

it('leaves the place out of a Board card\'s Session Actions, which the card\'s own items change', () => {
  expect(CARD_SESSION_ACTIONS).toEqual(['rename-session', 'move-to-topic', 'kill-session']);
  expect(WINDOW_ACTIONS).toEqual(['rename-window', 'close-window']);
});
