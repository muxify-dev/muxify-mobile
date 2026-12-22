import { systemClock, type Clock, type Timer } from '@/lib/clock';
import type { MessageId } from '@/outbox/key-lane';

/** A local, owned copy. Disposal never deletes the user's original file. */
export interface AttachmentFile {
  /**
   * Names the folder on the Host that an upload of this file writes. It is
   * chosen one time, so a second upload writes the same folder and leaves no
   * second copy.
   */
  id: string;
  uri: string;
  name: string;
  size: number;
  image: boolean;
  open(): { readBytes(length: number): Uint8Array; close(): void };
  dispose(): void;
}

export interface UploadProgress { sent: number; total: number }

export type Upload = (
  file: AttachmentFile,
  signal: AbortSignal,
  progress: (value: UploadProgress) => void,
) => Promise<string>;

export interface ComposerDestination {
  upload: Upload;
  /** Hands the message to the Pane's Lane, which pastes it, presses Enter and later settles `id`. */
  deliver(text: string, id: MessageId): void;
  /**
   * Gives the message to the Agent of `say.conversation` as a Say, through
   * its Chat Adapter on the Host. It goes into the say Lane of the Outbox
   * under `request`, its Request id: the Lane sends it again after a break,
   * and a Host Server that has `say-request` answers the repeat with the first
   * answer. `onEnd` hears how it ended, and can hear more than one end: a Say
   * in doubt can still be taken by a late answer. Throws when it cannot start.
   */
  say(say: Say, request: string, onEnd: (end: SayEnd) => void): void;
}

/**
 * How a Say ended. `took`: the Host has it, with the index of the user Entry
 * that it became, or null when the Agent does not know it yet. `refused`: it
 * did not reach the Agent. `in-doubt`: no answer, and the Host may have it.
 */
export type SayEnd =
  | { readonly kind: 'took'; readonly index: number | null }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'in-doubt'; readonly reason: string };

/** The Host request `say`: `text` as the user's turn, for the Agent of the conversation with this id. */
export interface Say {
  conversation: string;
  text: string;
}

export function uniqueId(): string {
  return `${systemClock.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('Send cancelled. Draft kept.');
}

/** Stop waiting promptly; the operation itself must also check before acting. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal, timeout?: number, clock: Clock = systemClock): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: Timer | null = null;
    const cleanup = () => { signal.removeEventListener('abort', abort); clock.cancel(timer); };
    const abort = () => { cleanup(); reject(new Error('Send cancelled. Draft kept.')); };
    signal.addEventListener('abort', abort);
    if (timeout) timer = clock.after(timeout, () => { cleanup(); reject(new Error('Upload timed out. Draft kept.')); });
    // Install handlers even when already aborted: a late rejection is owned.
    work.then((value) => { cleanup(); resolve(value); }, (error) => { cleanup(); reject(error); });
    if (signal.aborted) abort();
  });
}
