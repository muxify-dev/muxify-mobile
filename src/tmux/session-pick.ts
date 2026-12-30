import type { Attach, AttachState } from './attach';
import type { AttachHolder } from './attach-holder';

// Home has an opener per Host. The Title Sheet, Go to and the Edge Drawer
// have their own openers too. Only one pick can own the app's Attach.
const picks = new WeakMap<AttachHolder, AbortController>();
const moving = new WeakMap<AttachHolder, Promise<void>>();

export function beginPick(holder: AttachHolder): AbortController {
  picks.get(holder)?.abort();
  const attach = holder.current();
  if (attach?.state().heldPick) attach.cancelPick();
  const pick = new AbortController();
  picks.set(holder, pick);
  return pick;
}

export function cancelPick(holder: AttachHolder) {
  picks.get(holder)?.abort();
}

export function finishPick(holder: AttachHolder, pick: AbortController) {
  if (picks.get(holder) === pick) picks.delete(holder);
}

export function requireCurrent(signal: AbortSignal) {
  if (signal.aborted) throw new Error('This Session request is no longer current.');
}

/** Reads can overlap. A switch already sent or an Attach already closing must finish first. */
export async function moveToPick<T>(holder: AttachHolder, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const previous = moving.get(holder);
  if (previous) await previous;
  requireCurrent(signal);
  let release!: () => void;
  const done = new Promise<void>((resolve) => { release = resolve; });
  moving.set(holder, done);
  try {
    return await work();
  } finally {
    moving.delete(holder);
    release();
  }
}

export function waitingForLink(state: AttachState) {
  return state.typing.kind === 'waiting' &&
    (state.typing.for === 'reconnecting' || state.typing.for === 'restoring' || state.typing.for === 'switching');
}

/** Keep the old Session attached until the link can take the newest pick. */
export async function waitForLink(attach: Attach, signal: AbortSignal) {
  requireCurrent(signal);
  let unsubscribe: (() => void) | undefined;
  let wake!: () => void;
  try {
    await new Promise<void>((resolve) => {
      wake = resolve;
      signal.addEventListener('abort', wake);
      unsubscribe = attach.subscribe((state) => {
        if (!waitingForLink(state) || state.keyChanged) wake();
      });
    });
    requireCurrent(signal);
    if (attach.state().keyChanged) throw new Error('The Host key changed.');
    if (attach.state().typing.kind !== 'open') throw new Error('The Session is not connected.');
  } finally {
    unsubscribe?.();
    signal.removeEventListener('abort', wake);
  }
}
