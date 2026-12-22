/**
 * The Handoff: the move of a Chat message's text from the Composer's input to
 * its bubble to the Entry of the Transcript (D4, R8).
 *
 * The text is a field of exactly one variant of `Message`, so the type cannot
 * show it in the input and in a bubble at once. Each move below clears the
 * place the text came from:
 *
 *   draft ──send──▶ pending ──took──▶ pending (the Host has it) ──arrived──▶ in-transcript
 *                     │   ▲
 *               held  ▼   │ resend
 *                    held ──handBack──▶ draft   (also from pending, when the send failed before the Host)
 *
 * It is the only place that makes a Draft message, so the only place that chooses the input's text (R8): the
 * Composer writes the input's text from a Draft message alone, and `eslint.config.js` fails any other maker.
 *
 * Pure: no clock, no I/O. The Composer holds the Messages, and the Outbox's
 * say Lane or a Pane's key Lane sends them.
 */
import type { PendingMessage } from '@/chat/pending';
import type { HoldReason, MessageId } from '@/outbox/key-lane';

import type { AttachmentFile } from './types';

export interface Attachment {
  id: string;
  name: string;
  phase: 'preparing' | 'ready' | 'failed';
  file?: AttachmentFile;
}

/** Why a Say is held: a key Lane's reasons, or that the Host may have the text already. */
export type MessageHold = HoldReason | 'in-doubt';

/**
 * Where the Agent's Transcript will show the message: the conversation it went
 * to (null while the Agent has none yet: the first one that comes is its own),
 * and the Transcript's Entry count when the send began. A message with no
 * route, such as one sent from the Terminal View, has no bubble.
 */
export interface Route {
  readonly conversation: string | null;
  readonly from: number;
}

/** How the message travels: pasted into the Pane through its key Lane, or said to the Agent through the say Lane. */
export type Lane = { readonly kind: 'paste' } | { readonly kind: 'say'; readonly request: string };

/** The text in the input. */
export interface DraftMessage {
  readonly at: 'draft';
  readonly text: string;
  readonly attachments: readonly Attachment[];
}

/** The bubble: sent, and not in the Transcript yet. `took`: the Host has it, and the bubble waits for its Entry. */
export interface Pending {
  readonly at: 'pending';
  readonly id: MessageId;
  readonly lane: Lane;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  readonly sentAt: number;
  readonly route: Route | null;
  /** The index of the Entry the Host made of it, null when the Agent does not know it yet. Null `took`: not taken. */
  readonly took: { readonly index: number | null } | null;
}

/** The bubble of a Say that the Lane could not settle: the user decides (Send, Edit, Discard). */
export interface Held {
  readonly at: 'held';
  readonly id: MessageId;
  readonly request: string;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  readonly reasons: readonly MessageHold[];
  readonly route: Route | null;
}

/** No text: the Entry has it. */
export interface InTranscript {
  readonly at: 'in-transcript';
  readonly id: MessageId;
}

export type Message = DraftMessage | Pending | Held | InTranscript;

/** The Messages that still have a bubble. */
export type Bubble = Pending | Held;

export const EMPTY_DRAFT: DraftMessage = { at: 'draft', text: '', attachments: [] };

/** The input as the Handoff sees it. The Composer keeps its Draft's text and Attachments as a Draft message. */
export const inputOf = (input: { readonly text: string; readonly attachments: readonly Attachment[] }): DraftMessage =>
  ({ at: 'draft', text: input.text, attachments: input.attachments });

/** The user typed: the input has `text` now. */
export const typed = (draft: DraftMessage, text: string): DraftMessage => ({ ...draft, text });

/** Another Pane's input moves in, after the text this one has. */
export const merged = (into: DraftMessage, from: DraftMessage): DraftMessage => ({
  at: 'draft',
  text: [into.text, from.text].filter(Boolean).join('\n'),
  attachments: [...into.attachments, ...from.attachments],
});

/** The input empties at Send (D4): the text and the Attachments are the bubble's now. */
export function send(draft: DraftMessage, id: MessageId, lane: Lane, route: Route | null, now: number): Pending {
  return { at: 'pending', id, lane, text: draft.text, attachments: draft.attachments, sentAt: now, route, took: null };
}

/** The Host took the message, or the Lane delivered it. It stays a bubble until its Entry is in the Transcript. */
export function took(message: Bubble, index: number | null): Pending {
  if (message.at === 'pending' && message.took !== null) return message;
  return {
    at: 'pending', id: message.id, lane: message.at === 'pending' ? message.lane : { kind: 'say', request: message.request },
    text: message.text, attachments: message.attachments.map(named), sentAt: message.at === 'pending' ? message.sentAt : 0,
    route: message.route, took: { index },
  };
}

/** What an Attachment keeps once the Host has its file: its name, for the bubble. */
const named = ({ file: _file, ...rest }: Attachment): Attachment => rest;

/** The Lane cannot settle a Say: it waits in its bubble for the user. */
export function held(message: Pending, reasons: readonly MessageHold[]): Held | Pending {
  if (message.took !== null || message.lane.kind !== 'say') return message;
  return { at: 'held', id: message.id, request: message.lane.request, text: message.text, attachments: message.attachments, reasons, route: message.route };
}

/** The user sends a held Say again, with the same Request id: the Host gives the first answer if it has the text. */
export function resend(message: Held, now: number): Pending {
  return { at: 'pending', id: message.id, lane: { kind: 'say', request: message.request }, text: message.text, attachments: message.attachments, sentAt: now, route: message.route, took: null };
}

/**
 * The text goes back to the input: the send failed before the Host, or the
 * user chose Edit. It comes after what the user typed since, so that the text
 * the user is writing now stays where it is.
 */
export function handBack(message: Bubble, typed: DraftMessage): DraftMessage {
  return {
    at: 'draft',
    text: [typed.text, message.text].filter((part) => part !== '').join('\n'),
    attachments: [...typed.attachments, ...message.attachments],
  };
}

/** The Entry is in the Transcript: the bubble goes, and the Entry has the text. */
export function arrived(message: Bubble): InTranscript {
  return { at: 'in-transcript', id: message.id };
}

/** The bubble's text: the message's text, and the names of its Attachments on a second line. */
export function bubbleText(message: Bubble): string {
  return [message.text, message.attachments.map((item) => item.name).join(', ')].filter(Boolean).join('\n');
}

/**
 * What the Chat View draws of a bubble, and what `stillPending` matches against
 * the Transcript. A message with no route (sent from the Terminal View) has none.
 */
export function bubbleOf(message: Bubble): PendingMessage | null {
  if (message.route === null) return null;
  const heard = message.at === 'pending' ? message.took : null;
  return {
    id: message.id,
    text: bubbleText(message),
    conversation: message.route.conversation,
    from: message.route.from,
    sent: heard !== null,
    index: heard?.index ?? null,
    ...(message.at === 'held' ? { held: true as const } : {}),
  };
}
