import { createTestClock } from '@/lib/test-clock';
import type { LiveListing } from '@/ssh/host-listing-feed';
import { parseEnvironment } from '@/topics/environment';
import { snapshotPush } from '@/test-support/fake-host-server';
import type { SavedListing } from '@/storage/records';

import { keepListingsSaved } from './saved-listings';

function setup() {
  const clock = createTestClock(10_000);
  const listings = new Map<string, LiveListing>();
  const heard = new Set<(hostId: string) => void>();
  const saved: SavedListing[] = [];
  const stop = keepListingsSaved(
    {
      listing: (hostId) => listings.get(hostId) ?? null,
      subscribeListing: (listener) => {
        heard.add(listener);
        return () => { heard.delete(listener); };
      },
    },
    { saveListing: async (entry) => { saved.push(entry); } },
    clock,
  );
  const push = (hostId: string, label: string) => {
    const snapshot = parseEnvironment(snapshotPush({ topics: [{ id: 't', label, benched: false }] }));
    listings.set(hostId, { server: { kind: 'live' } as LiveListing['server'], received: { snapshot, at: clock.now() }, doubt: null });
    heard.forEach((listener) => listener(hostId));
    return snapshot;
  };
  const notify = (hostId: string) => heard.forEach((listener) => listener(hostId));
  return { clock, saved, push, notify, stop, listening: () => heard.size };
}

describe('keepListingsSaved', () => {
  it('saves the first push at once, with when it came', () => {
    const { saved, push } = setup();
    const snapshot = push('h1', 'One');
    expect(saved).toEqual([{ hostId: 'h1', snapshot, at: 10_000 }]);
  });

  it('writes a burst once, then its newest push after the gap', () => {
    const { clock, saved, push } = setup();
    push('h1', 'One');
    clock.advance(500);
    push('h1', 'Two');
    clock.advance(500);
    const newest = push('h1', 'Three');
    expect(saved).toHaveLength(1);

    clock.advance(999);
    expect(saved).toHaveLength(1);
    clock.advance(1);
    expect(saved).toHaveLength(2);
    expect(saved[1]).toEqual({ hostId: 'h1', snapshot: newest, at: 11_000 });
    expect(clock.pending()).toBe(0);
  });

  it('keeps each Host on its own gap', () => {
    const { clock, saved, push } = setup();
    push('h1', 'One');
    clock.advance(100);
    push('h2', 'Two');
    expect(saved.map((entry) => entry.hostId)).toEqual(['h1', 'h2']);
  });

  it('writes again at once when the gap has passed', () => {
    const { clock, saved, push } = setup();
    push('h1', 'One');
    clock.advance(2000);
    push('h1', 'Two');
    expect(saved).toHaveLength(2);
  });

  it('writes nothing for a change that brings no new push', () => {
    const { saved, push, notify, clock } = setup();
    push('h1', 'One');
    clock.advance(5000);
    notify('h1');
    expect(saved).toHaveLength(1);
    expect(clock.pending()).toBe(0);
  });

  it('stops listening and drops a write that waits', () => {
    const { clock, saved, push, stop, listening } = setup();
    push('h1', 'One');
    push('h1', 'Two');
    stop();
    clock.advance(5000);
    expect(saved).toHaveLength(1);
    expect(listening()).toBe(0);
  });
});
