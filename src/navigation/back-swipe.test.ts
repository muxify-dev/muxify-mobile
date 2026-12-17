import { BACK_EDGE, backSwipeOptions, startsAtBackEdge } from './back-swipe';

describe('startsAtBackEdge', () => {
  it('gives a drag right from the band to back', () => {
    expect(startsAtBackEdge(0, 12)).toBe(true);
    expect(startsAtBackEdge(BACK_EDGE - 1, 12)).toBe(true);
  });

  it('keeps a drag right from outside the band, and any drag left', () => {
    expect(startsAtBackEdge(BACK_EDGE, 12)).toBe(false);
    expect(startsAtBackEdge(200, 12)).toBe(false);
    expect(startsAtBackEdge(4, -12)).toBe(false);
  });
});

describe('backSwipeOptions', () => {
  it('goes back with UIKit\'s edge pop, and keeps the content pop off', () => {
    expect(backSwipeOptions('edge')).toEqual({ gestureEnabled: true, fullScreenGestureEnabled: false });
  });

  it('does not go back at all when off', () => {
    expect(backSwipeOptions('off').gestureEnabled).toBe(false);
  });
});
