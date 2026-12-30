import { coverNotice, coverOf, type CoverFacts } from '@/domain/cover';

import { coldStartRoute, pageCover, phoneTabRoute, placeTabRoute } from './place-tab-route';

const TAB = { url: 'http://localhost:3000/', page: 'http://localhost:3000/docs', scrollY: 120, window: '@4' };
const LAST = { hostId: 'host1', session: 'main', topicId: null };

describe('coldStartRoute', () => {
  it('opens the Web View of a Place with a Tab, and no Terminal Screen', () => {
    expect(coldStartRoute(LAST, TAB)).toEqual({
      pathname: '/web-view',
      params: { url: TAB.url, window: '@4', page: TAB.page, scrollY: '120', hostId: 'host1', session: 'main', reconnect: '1' },
    });
  });

  it('keeps the Topic of a Last Place in a Topic', () => {
    expect(coldStartRoute({ ...LAST, topicId: 't1' }, TAB)).toEqual({
      pathname: '/web-view',
      params: { url: TAB.url, window: '@4', page: TAB.page, scrollY: '120', hostId: 'host1', session: 'main', topicId: 't1', reconnect: '1' },
    });
  });

  it('opens the Terminal Screen when the Place has no Tab', () => {
    expect(coldStartRoute(LAST, null)).toEqual({
      pathname: '/terminal',
      params: { hostId: 'host1', session: 'main', reconnect: '1' },
    });
  });
});

describe('the Web View of a Phone Tab', () => {
  it('opens a tapped link with the id of the Window it belongs to', () => {
    expect(phoneTabRoute('http://localhost:3000/', '@4')).toEqual({
      pathname: '/web-view',
      params: { url: 'http://localhost:3000/', window: '@4' },
    });
  });

  it('opens a Place whose Tab is a Phone Tab in its Window, where it was left', () => {
    expect(placeTabRoute(TAB).params).toEqual({ url: TAB.url, window: '@4', page: TAB.page, scrollY: '120' });
  });

  it('opens a page picked in the Title Sheet with the title it shows meanwhile', () => {
    expect(phoneTabRoute('http://localhost:3000/', '@4', { at: { page: 'http://localhost:3000/a', scrollY: 9 }, title: 'Vite' }).params)
      .toEqual({ url: 'http://localhost:3000/', window: '@4', page: 'http://localhost:3000/a', scrollY: '9', title: 'Vite' });
  });
});

describe('the reconnect behind the saved page', () => {
  const opening: CoverFacts = {
    place: { hostName: 'Dev Host', session: 'api' }, lookup: { kind: 'at', step: 'connecting' }, missing: null, attach: null,
  };
  const page = 'https://example.org/guide';

  it('lets the phone show a public site while the Host connects or fails', () => {
    expect(pageCover(page, coverOf(opening))).toEqual({ kind: 'none' });
    const failed = coverOf({ ...opening, lookup: { kind: 'failed', step: 'connecting', reason: 'Timed out' } });
    expect(pageCover(page, failed)).toEqual({ kind: 'none' });
  });

  it.each(['http://localhost:3000', 'http://devbox', 'https://dev.ts.net', 'http://100.64.0.1'])(
    'keeps the existing reconnect for %s', (url) => {
      const reconnect = coverOf(opening);
      expect(pageCover(url, reconnect)).toBe(reconnect);
    },
  );

  it('keeps the action to review the key if it changes after the Session opened', () => {
    const changed = coverOf({
      ...opening, lookup: { kind: 'found' },
      attach: { typing: { kind: 'waiting', for: 'host-key' }, step: 'attaching', paintedOnce: true },
    });
    const onAction = jest.fn();
    const question = coverNotice({ key: 'web-host-key', cover: pageCover(page, changed), onAction });
    expect(question?.title).toBe('Dev Host presented a different host key');
    expect(onAction).not.toHaveBeenCalled();
    if (!question || !('actions' in question) || !question.actions) throw new Error('No question about the changed key');
    question.actions[0].onPress();
    expect(onAction).toHaveBeenCalledWith('accept-key');
  });

  it('keeps the question about a changed Host key over a public site', () => {
    const changed = coverOf({ ...opening, lookup: { kind: 'failed', step: 'checking-host-key', fingerprint: 'new' } });
    expect(pageCover(page, changed)).toMatchObject({
      kind: 'content', says: { kind: 'failure', failure: { stop: 'key-changed', actions: ['accept-key', 'go-home'] } },
    });
  });
});
