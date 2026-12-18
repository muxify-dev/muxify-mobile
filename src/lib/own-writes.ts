import { systemClock, type Clock } from '@/lib/clock';

/** How long the answer of a write waits for the Listing that shows its result. */
export const OWN_WRITE_MS = 5000;

const answered = new Map<string, number>();

/**
 * The user's own write to this Host has been answered (every Host Write goes
 * through `useHostWrites`). The first Listing from that Host after this is its
 * result, so Home shows it at once.
 */
export function noteWriteAnswered(hostId: string, clock: Clock = systemClock): void {
  answered.set(hostId, clock.now());
}

/**
 * Whether a Listing that arrives now from this Host is the result of the
 * user's own write. It is true once for each answer, and not later than
 * OWN_WRITE_MS after it. No Request id ties a Listing to a write, so the
 * order of arrival does.
 */
export function takeOwnListing(hostId: string, clock: Clock = systemClock): boolean {
  const at = answered.get(hostId);
  if (at === undefined) return false;
  answered.delete(hostId);
  return clock.now() - at < OWN_WRITE_MS;
}

/** Forgets every write, for a test that must not see the one before it. */
export function forgetOwnWrites(): void {
  answered.clear();
}
