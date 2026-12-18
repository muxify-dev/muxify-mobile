import { createTestClock } from './test-clock';
import { isOwnChange, noteOwnWrite, OWN_WRITE_MS } from './own-writes';

describe('own writes', () => {
  it('takes a change as the user own for OWN_WRITE_MS after a write, of that Host only', () => {
    const clock = createTestClock(1000);
    expect(isOwnChange('own-a', clock)).toBe(false);
    noteOwnWrite('own-a', clock);
    expect(isOwnChange('own-a', clock)).toBe(true);
    expect(isOwnChange('own-b', clock)).toBe(false);
    clock.advance(OWN_WRITE_MS - 1);
    expect(isOwnChange('own-a', clock)).toBe(true);
    clock.advance(1);
    expect(isOwnChange('own-a', clock)).toBe(false);
  });
});
