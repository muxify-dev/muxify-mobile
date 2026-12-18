import { systemClock, type Clock } from '@/lib/clock';

/**
 * How long after the user's own write to a Host a change from that Host is
 * taken as the result of it: the write's answer, and the push that follows.
 */
export const OWN_WRITE_MS = 5000;

const lastWrite = new Map<string, number>();

/** The user's own write to this Host starts or ends now (every Host Write goes through `useHostWrites`). */
export function noteOwnWrite(hostId: string, clock: Clock = systemClock): void {
  lastWrite.set(hostId, clock.now());
}

/** Whether a change that arrives now from this Host is the user's own, so Home shows it at once. */
export function isOwnChange(hostId: string, clock: Clock = systemClock): boolean {
  const at = lastWrite.get(hostId);
  return at !== undefined && clock.now() - at < OWN_WRITE_MS;
}

/** Forgets every write, for a test that must not see the one before it. */
export function forgetOwnWrites(): void {
  lastWrite.clear();
}
