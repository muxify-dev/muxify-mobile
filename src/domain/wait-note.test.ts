import { ASK_MS, BACKOFF_MS, GRACE_MS } from '@/tmux/link-watch';

import { nextWaitNoteAt, waitNote } from './wait-note';

describe('the note of a wait that does not end', () => {
  it('says nothing at first, then that it takes long, too long, and what to check', () => {
    const said = [0, 7_999, 8_000, 17_999, 18_000, 59_999, 60_000, 600_000].map(waitNote);
    const [long, tooLong, check] = [said[2], said[4], said[6]];
    expect(said).toEqual([null, null, long, long, tooLong, tooLong, check, check]);
    expect(long).toBe('This is taking longer than usual.');
    expect(tooLong).toBe('This is taking too long. Something may be wrong.');
    expect(check).toBe('Still no answer. Check that the Host is on and that this device is online.');
  });

  it('names each time that the words change, and then none', () => {
    const changes: number[] = [];
    for (let at = nextWaitNoteAt(0); at !== null; at = nextWaitNoteAt(at)) changes.push(at);
    expect(changes).toEqual([8_000, 18_000, 60_000]);
  });

  it('follows the limits of the Link Watch', () => {
    const quickTries = BACKOFF_MS.slice(0, -1).reduce((sum, ms) => sum + ms, 0);
    const first = nextWaitNoteAt(0)!;
    expect(first).toBe(ASK_MS);
    expect(nextWaitNoteAt(first)).toBe(quickTries);
    expect(quickTries).toBeGreaterThan(GRACE_MS);
  });
});
