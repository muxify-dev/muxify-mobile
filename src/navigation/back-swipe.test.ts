import { backSwipeOptions } from './back-swipe';

describe('backSwipeOptions', () => {
  it('goes back with UIKit\'s edge pop, and keeps the content pop off', () => {
    expect(backSwipeOptions('edge')).toEqual({ gestureEnabled: true, fullScreenGestureEnabled: false });
  });

  it('does not go back at all when off', () => {
    expect(backSwipeOptions('off').gestureEnabled).toBe(false);
  });
});
