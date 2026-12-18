import { createTestClock } from './test-clock';
import { forgetOwnWrites, noteWriteAnswered, OWN_WRITE_MS, takeOwnListing } from './own-writes';

describe('own writes', () => {
  beforeEach(forgetOwnWrites);

  it('takes the first Listing after a write is answered as its result, once, and of that Host only', () => {
    const clock = createTestClock(1000);
    expect(takeOwnListing('a', clock)).toBe(false);
    noteWriteAnswered('a', clock);
    expect(takeOwnListing('b', clock)).toBe(false);
    expect(takeOwnListing('a', clock)).toBe(true);
    expect(takeOwnListing('a', clock)).toBe(false);
  });

  it('takes no Listing later than OWN_WRITE_MS after the answer', () => {
    const clock = createTestClock(1000);
    noteWriteAnswered('a', clock);
    clock.advance(OWN_WRITE_MS);
    expect(takeOwnListing('a', clock)).toBe(false);
  });
});
