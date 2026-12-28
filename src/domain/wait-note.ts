/**
 * What a wait says of itself when it does not end: that it takes too long, in
 * words that get stronger (ADR 0110). `NoticeLayer` adds it to each Wait, and
 * the Connection Screen shows it under its title, so no screen words it alone.
 *
 * The times follow the Link Watch's own limits, and `wait-note.test.ts` keeps
 * them together: the first is how long a Host may be silent before the app
 * asks whether the link is alive (`ASK_MS`), and the second is when the quick
 * tries of the Backoff are used up and only the slow ones are left.
 */
const WAIT_NOTES = [
  { afterMs: 60_000, text: 'Still no answer. Check that the Host is on and that this device is online.' },
  { afterMs: 18_000, text: 'This is taking too long. Something may be wrong.' },
  { afterMs: 8_000, text: 'This is taking longer than usual.' },
] as const;

/** The note of a wait that has run for `ms`, or null while that is not long. */
export function waitNote(ms: number): string | null {
  return WAIT_NOTES.find((note) => ms >= note.afterMs)?.text ?? null;
}

/** How long a wait has run when its note next changes, or null after the last one. */
export function nextWaitNoteAt(ms: number): number | null {
  return WAIT_NOTES.findLast((note) => note.afterMs > ms)?.afterMs ?? null;
}
