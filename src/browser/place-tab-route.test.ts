import { coldStartRoute, phoneTabRoute, placeTabRoute } from './place-tab-route';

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
