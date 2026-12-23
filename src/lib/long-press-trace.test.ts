import { MEANT_AS_PRESS_MS, pressTraceLine } from './long-press-trace';

describe('the Log line of a long press', () => {
  it('says where a press that took ended', () => {
    expect(pressTraceLine('mouse layer', 'began', 351)).toBe('long press began on the mouse layer after 351 ms');
    expect(pressTraceLine('Surface', 'began')).toBe('long press began on the Surface');
    expect(pressTraceLine('Surface', 'noText')).toBe('long press on the Surface found no text: Paste only');
  });

  it('says how a finger held long enough to be a press failed to become one', () => {
    expect(pressTraceLine('mouse layer', 'drifted', 260)).toBe('long press on the mouse layer drifted past its slop after 260 ms');
    expect(pressTraceLine('mouse layer', 'lifted', 300.4)).toBe('long press on the mouse layer lifted early after 300 ms');
    expect(pressTraceLine('mouse layer', 'cancelled', 220)).toBe('long press on the mouse layer was taken away after 220 ms');
    expect(pressTraceLine('Surface', 'drifted')).toBe('long press on the Surface drifted past its slop');
  });

  it('says nothing of a tap or the start of a scroll', () => {
    expect(pressTraceLine('mouse layer', 'lifted', 80)).toBeNull();
    expect(pressTraceLine('mouse layer', 'drifted', MEANT_AS_PRESS_MS - 1)).toBeNull();
    expect(pressTraceLine('mouse layer', 'cancelled', 10)).toBeNull();
  });
});
