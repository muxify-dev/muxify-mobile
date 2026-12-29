/**
 * A Session as the Host Screen needs it, from either way the Host can say what
 * it has: tmux's own listing, which counts Windows, or the Topics snapshot,
 * which does not.
 */
export interface ListedSession {
  name: string;
  windowCount: number | undefined;
}

/**
 * What the Host has to say for itself, once asked.
 *
 * A state machine rather than a boolean, because the Host Screen asks again
 * every time it comes back into focus — closing the Edit sheet, closing the New
 * Session sheet, coming Home from the Terminal Screen — and the asking must not
 * be visible. It used to be: the screen dropped to `reading` with nothing in
 * hand, which emptied the Available list, blanked the Session count and took
 * the window count off every remembered row, and a second later put it all
 * back. Every trip through a sheet flashed the whole screen.
 *
 * So a question in flight carries the last answer with it. The screen draws
 * what it already had until a better answer arrives, and a re-read shows as
 * nothing at all — which is what it should look like, because nothing the user
 * did was about the Host's Session list.
 *
 * A refusal says nothing about which Sessions still exist. Only an answer
 * can remove a row.
 */
export type Listing =
  | { phase: 'reading'; sessions?: ListedSession[] }
  | { phase: 'read'; sessions: ListedSession[] }
  | { phase: 'failed'; message: string; sessions?: ListedSession[] }
  /** The Host could not be used. Its Host Problem says why, so the Listing says nothing. */
  | { phase: 'host-problem'; sessions?: ListedSession[] };

/** Before the Host has been asked anything. */
export const UNASKED: Listing = { phase: 'reading' };

/** Asking again, without taking down the answer already on screen. */
export function asking(previous: Listing): Listing {
  const held = lastAnswer(previous);
  return held === undefined ? { phase: 'reading' } : { phase: 'reading', sessions: held };
}

/** The Host answered. */
export function answered(sessions: ListedSession[]): Listing {
  return { phase: 'read', sessions };
}

/** The Host could not be asked, or refused. */
export function refused(message: string, previous: Listing = UNASKED): Listing {
  return { ...asking(previous), phase: 'failed', message };
}

/** The Host could not be asked. It has not answered yet. */
export const HOST_PROBLEM: Listing = { phase: 'host-problem' };

export function hostProblem(previous: Listing): Listing {
  return { ...asking(previous), phase: 'host-problem' };
}

/** What the Host last said, or undefined before it has said anything. */
export function lastAnswer(listing: Listing): ListedSession[] | undefined {
  return listing.sessions;
}
