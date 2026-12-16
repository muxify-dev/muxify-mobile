import { speakingAs } from '@/diagnostics/log';
import { deviceLog } from '@/diagnostics/device-log';
import { describeError } from '@/lib/describe-error';
import type { Clock } from '@/lib/clock';
import type { HostConnections } from '@/ssh/host-connections';
import type { Received } from '@/ssh/host-listing-feed';
import type { HostStore } from '@/storage/store';

/** The least time between two writes of one Host's Listing. */
export const LISTING_SAVE_GAP_MS = 2000;

const say = speakingAs(deviceLog(), 'host');

/**
 * Keeps the file's copy of each Host's Listing as new as its Host Server's
 * latest push, so a cold start can show a Host's Topics before it answers.
 * A Host that pushes in bursts is written at most once per
 * `LISTING_SAVE_GAP_MS`, and the last push of a burst is the one written.
 * Answers the way to stop: a write still waiting is dropped.
 */
export function keepListingsSaved(
  connections: Pick<HostConnections, 'listing' | 'subscribeListing'>,
  store: Pick<HostStore, 'saveListing'>,
  clock: Clock,
): () => void {
  const seen = new Map<string, Received>();
  const lastWrite = new Map<string, number>();
  const waiting = new Map<string, unknown>();

  const write = (hostId: string, received: Received) => {
    lastWrite.set(hostId, clock.now());
    store.saveListing({ hostId, snapshot: received.snapshot, at: received.at }).catch((error: unknown) => {
      say(`could not save the Listing of ${hostId}: ${describeError(error)}`);
    });
  };

  const stopHearing = connections.subscribeListing((hostId) => {
    const received = connections.listing(hostId)?.received ?? null;
    if (received === null || received === seen.get(hostId)) return;
    seen.set(hostId, received);
    const since = clock.now() - (lastWrite.get(hostId) ?? -Infinity);
    if (since >= LISTING_SAVE_GAP_MS) {
      write(hostId, received);
      return;
    }
    if (waiting.has(hostId)) return;
    waiting.set(hostId, clock.after(LISTING_SAVE_GAP_MS - since, () => {
      waiting.delete(hostId);
      const newest = seen.get(hostId);
      if (newest !== undefined) write(hostId, newest);
    }));
  });

  return () => {
    stopHearing();
    for (const timer of waiting.values()) clock.cancel(timer);
    waiting.clear();
  };
}
