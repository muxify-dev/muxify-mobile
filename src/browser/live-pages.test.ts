import type { TabId } from '@/domain/window-tabs';
import type { Clock } from '@/lib/clock';
import { placeOwner, type PlaceOwner } from '@/storage/records';

import { createLivePages } from './live-pages';

const URL = 'http://dev.tail0000.ts.net:3000/';
const START = { page: URL, scrollY: 0 };
const TOPIC_A = placeOwner('topic-a', 'main');
const TOPIC_B = placeOwner('topic-b', 'main');
const SESSION = placeOwner(null, 'main');
const key = (hostId: string, owner: PlaceOwner, window = '@1') => ({ tab: null, hostId, owner, url: URL, window });

function clockAt(): Clock & { set(ms: number): void } {
  let now = 0;
  return { now: () => now, after: () => null, cancel: () => {}, set: (ms) => { now = ms; } };
}

function listed(topics: string[], sessions: string[], windows: string[] | null = null) {
  return { topics: new Set(topics), sessions: new Set(sessions), windows: windows === null ? null : new Set(windows) };
}

describe('Live Pages', () => {
  it('gives back the same page when its owner opens the Tab again', () => {
    const pages = createLivePages();
    const first = pages.open(key('host1', TOPIC_A), START);
    expect(pages.open(key('host1', TOPIC_A), { page: `${URL}later`, scrollY: 300 })).toBe(first);
    expect(pages.all()).toEqual([first]);
  });

  it('gives each owner its own page of the same Tab, so a form in one Topic is not in another', () => {
    const pages = createLivePages();
    const inA = pages.open(key('host1', TOPIC_A), START);
    const inB = pages.open(key('host1', TOPIC_B), START);
    const inSession = pages.open(key('host1', SESSION), START);
    const onOtherHost = pages.open(key('host2', TOPIC_A), START);
    expect(new Set([inA.id, inB.id, inSession.id, onOtherHost.id]).size).toBe(4);
  });

  it('releases a closed page, and opening the Tab again loads a new one', () => {
    const pages = createLivePages();
    const first = pages.open(key('host1', TOPIC_A), START);
    const other = pages.open(key('host1', TOPIC_B), START);
    pages.close(first.id);
    expect(pages.all()).toEqual([other]);
    expect(pages.open(key('host1', TOPIC_A), START).id).not.toBe(first.id);
  });

  it('releases the pages of a Topic or Session that the Host no longer lists, on that Host only', () => {
    const clock = clockAt();
    const pages = createLivePages(clock);
    const closedTopic = pages.open(key('host1', TOPIC_A), START);
    const openTopic = pages.open(key('host1', TOPIC_B), START);
    const goneSession = pages.open(key('host1', placeOwner(null, 'old')), START);
    const liveSession = pages.open(key('host1', SESSION), START);
    const otherHost = pages.open(key('host2', TOPIC_A), START);
    clock.set(10);
    pages.prune('host1', listed(['topic-b'], ['main']), 10);
    expect(pages.all()).toEqual([openTopic, liveSession, otherHost]);
    expect(pages.all()).not.toContain(closedTopic);
    expect(pages.all()).not.toContain(goneSession);
  });

  it('keeps a page opened after the Listing was received, whose Topic may be newer than it', () => {
    const clock = clockAt();
    const pages = createLivePages(clock);
    clock.set(20);
    const page = pages.open(key('host1', TOPIC_A), START);
    pages.prune('host1', listed([], []), 10);
    expect(pages.all()).toEqual([page]);
  });

  it('releases the page of a Phone Tab whose Window a complete Listing no longer has, and no page when the Listing does not say', () => {
    const clock = clockAt();
    const pages = createLivePages(clock);
    const inWindow3 = pages.open(key('host1', TOPIC_A, '@3'), START);
    pages.open(key('host1', TOPIC_A, '@4'), START);
    clock.set(10);

    pages.prune('host1', listed(['topic-a'], [], null), 10);
    expect(pages.all()).toHaveLength(2);

    pages.prune('host1', listed(['topic-a'], [], ['@3']), 10);
    expect(pages.all()).toEqual([inWindow3]);
  });

  it('releases every page of a deleted Host', () => {
    const pages = createLivePages();
    pages.open(key('host1', TOPIC_A), START);
    pages.open(key('host1', SESSION), START);
    const kept = pages.open(key('host2', TOPIC_A), START);
    pages.releaseHost('host1');
    expect(pages.all()).toEqual([kept]);
  });

  it('tells its listeners when a page opens or is released, and not when nothing changes', () => {
    const pages = createLivePages();
    const heard = jest.fn();
    pages.subscribe(heard);
    const page = pages.open(key('host1', TOPIC_A), START);
    pages.open(key('host1', TOPIC_A), START);
    pages.prune('host1', listed(['topic-a'], []), 1_000);
    pages.close(page.id);
    pages.close(page.id);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('keeps the Phone Tab of a Window apart from the Phone Tabs of other Windows', () => {
    const pages = createLivePages();
    const inWindow3 = pages.open(key('host1', TOPIC_A, '@3'), START);
    const inWindow4 = pages.open(key('host1', TOPIC_A, '@4'), START);
    expect(inWindow3.id).not.toBe(inWindow4.id);
    expect(pages.find(key('host1', TOPIC_A, '@3'))).toBe(inWindow3);
    expect(pages.find(key('host1', TOPIC_A, '@5'))).toBeNull();
  });

  it('shows the page again when the same link is tapped in the same Window', () => {
    const pages = createLivePages();
    const first = pages.open(key('host1', TOPIC_A, '@3'), START);
    expect(pages.open(key('host1', TOPIC_A, '@3'), { page: `${URL}other`, scrollY: 9 })).toBe(first);
    expect(pages.all()).toEqual([first]);
  });

  it('stays loaded when the Window gives its Tab an id, and is found by that id under every owner', () => {
    const pages = createLivePages();
    const page = pages.open(key('host1', TOPIC_A), START);
    pages.identify(page.id, 't1' as TabId);
    expect(pages.all()).toEqual([{ ...page, tab: 't1' }]);
    expect(pages.find({ ...key('host1', TOPIC_B), tab: 't1' as TabId })?.id).toBe(page.id);
  });
});

it.each([TOPIC_A, SESSION])('keeps only the visible page of a missing owner until Back', (owner) => {
  const pages = createLivePages(clockAt());
  const first = pages.open(key('dev', owner), START);
  pages.open(key('dev', owner, '@2'), START);
  const leave = pages.show(first.id);
  pages.prune('dev', listed([], []), 10);
  expect(pages.all()).toEqual([{ ...first, ownerGone: true }]);
  leave();
  expect(pages.all()).toHaveLength(0);
});

it('keeps the same page after its Topic comes back', () => {
  const pages = createLivePages(clockAt());
  const first = pages.open(key('dev', TOPIC_A), START);
  const leave = pages.show(first.id);
  pages.prune('dev', listed([], []), 10);
  pages.prune('dev', listed(['topic-a'], []), 11);
  leave();
  expect(pages.all()).toEqual([first]);
});
