import type { Attach } from '@/tmux/attach';

import { backName, isAt, overHome, placeOf, readReturn, stackAfterLink, type LeftPlace, type StackRoute } from './link-stack';

const home = { key: 'h', name: 'index' };
const link = { key: 'l', name: 'select' };
const opened = { name: 'terminal', params: { hostId: 'mac', session: 'new', topicId: null } };
const tab = { url: 'http://mac:4747/', page: 'http://mac:4747/list', window: '@2', scrollY: 40 };
const onPage: LeftPlace = { hostId: 'mac', session: 'old', topicId: 't1', name: 'Pult', tab };
const inSession: LeftPlace = { hostId: 'mac', session: 'old', topicId: null, name: 'old', tab: null };
const names = (routes: readonly StackRoute[]) => routes.map((route) => route.name);

it('puts a return in the place of the screen that showed the Session, and keeps the page and its place', () => {
  const routes = stackAfterLink([home, { key: 'w', name: 'web-view' }, link], onPage, opened);
  expect(names(routes)).toEqual(['index', 'return-to', 'terminal']);
  expect(readReturn(routes[1]!.params!)).toEqual(onPage);
  const plain = stackAfterLink([home, { key: 't', name: 'terminal' }, link], inSession, opened);
  expect(readReturn(plain[1]!.params!)).toEqual(inSession);
});

it('keeps Settings and a sub-agent over the place, as the same screens, and closes a sheet', () => {
  const settings = { key: 's', name: 'settings' };
  const thread = { key: 'c', name: 'chat-thread' };
  const sheet = { key: 'r', name: 'rename' };
  const routes = stackAfterLink([home, { key: 't', name: 'terminal' }, thread, settings, sheet, link], inSession, opened);
  expect(names(routes)).toEqual(['index', 'return-to', 'chat-thread', 'settings', 'terminal']);
  expect(routes[2]).toBe(thread);
  expect(routes[3]).toBe(settings);
});

it('leaves only Home under it when the link came over Home, at a cold start, or to the Session on screen', () => {
  expect(names(stackAfterLink([home, link], inSession, opened))).toEqual(['index', 'terminal']);
  expect(names(stackAfterLink([link], null, opened))).toEqual(['index', 'terminal']);
  const same = { ...inSession, session: 'new' };
  expect(names(stackAfterLink([home, { name: 'terminal' }, link], same, opened))).toEqual(['index', 'terminal']);
  // A page of the same Session is another screen, so Back shows it again.
  expect(names(stackAfterLink([home, { name: 'web-view' }, link], { ...same, tab }, opened))).toEqual(['index', 'return-to', 'terminal']);
});

it('returns to one place only, when two screens showed the one Attach', () => {
  expect(names(stackAfterLink([home, { name: 'terminal' }, { name: 'web-view' }, link], onPage, opened))).toEqual(['index', 'return-to', 'terminal']);
});

it('goes back one link at a time', () => {
  const first = stackAfterLink([home, { name: 'web-view' }, link], onPage, opened);
  expect(names(stackAfterLink([...first, link], inSession, opened))).toEqual(['index', 'return-to', 'return-to', 'terminal']);
});

it('puts Home under a Terminal Screen and takes away what cannot stay', () => {
  const top = { key: 't', name: 'terminal' };
  const good = [home, { name: 'return-to' }, top];
  expect(overHome(good)).toBe(good);
  expect(overHome([top])).toEqual([{ name: 'index' }, top]);
  expect(overHome([home, { name: 'terminal' }, { name: 'rename' }, top])).toEqual([home, top]);
});

it('names where Back goes, in words that fit beside the title, and nothing for Home', () => {
  expect(backName(undefined)).toBeNull();
  expect(backName(home)).toBeNull();
  const to = (left: LeftPlace) => backName(stackAfterLink([home, { name: 'terminal' }, link], left, opened)[1]);
  expect(to(onPage)).toBe('Pult');
  expect(to({ ...onPage, name: 'A very long title of a page' })).toBe('Page');
  expect(to({ ...inSession, name: 'muxify-mobile/titles' })).toBe('Session');
  expect(to({ ...inSession, topicId: 't1', name: 'Muxify Mobile: Titles' })).toBe('Topic');
  expect(backName({ name: 'settings' })).toBe('Settings');
});

it('takes the place from the Attach', () => {
  const attach = (topic: unknown) => ({ hostId: 'mac', state: () => ({ sessionName: 'old', topic }) }) as unknown as Attach;
  const inTopic = attach({ id: 't1', view: { kind: 'loading', last: { label: 'Fix login' } } });
  expect(placeOf(null, null, '')).toBeNull();
  expect(placeOf(attach(null), null, '')).toEqual(inSession);
  expect(placeOf(inTopic, null, '')).toEqual({ ...inSession, topicId: 't1', name: 'Fix login' });
  expect(placeOf(inTopic, tab, 'Pult')).toEqual(onPage);
  expect(isAt(inTopic, onPage)).toBe(true);
  expect(isAt(attach(null), onPage)).toBe(false);
  expect(isAt(null, onPage)).toBe(false);
});
