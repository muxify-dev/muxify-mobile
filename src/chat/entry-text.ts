import * as Clipboard from 'expo-clipboard';

import type { Entry } from '@/chat/conversation';
import type { EntryRead } from '@/chat/older-entries';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { Raise } from '@/hooks/use-raised-notices';
import { describeError } from '@/lib/describe-error';

const say = speakingAs(deviceLog(), 'chat');

/**
 * The Entry of a message row, from the row's key `entry N`, or null when the
 * conversation no longer holds it: a new `head`, or a key of another kind.
 */
export function messageEntry(entries: readonly Entry[], key: string): Entry | null {
  const found = /^entry (\d+)$/.exec(key);
  if (found === null) return null;
  const index = Number(found[1]);
  return entries.find((entry) => entry.index === index) ?? null;
}

/**
 * The whole text of an Entry, as the Agent or the user wrote it. An Entry that
 * the Host cut is read whole first, as Show all reads it (ADR 0050).
 */
export async function wholeText(entry: Entry, conversation: string | null, read: EntryRead | null): Promise<string> {
  if (entry.clipped === null) return entry.text;
  if (read === null || conversation === null) throw new Error('No Host Server to read from');
  const end = await read({ conversation, index: entry.index, whole: true }, new AbortController().signal);
  if (end.kind === 'failed') throw new Error(end.reason);
  const whole = end.answer.entries.find((one) => one.index === entry.index);
  if (whole === undefined) throw new Error('The Host did not send the message');
  return whole.text;
}

/** An action on a message whose Entry is gone: a Note, so the tap does not end in silence. */
export function messageGone(key: string, raise: Pick<Raise, 'tell'>): void {
  say(`no Entry for the row ${key}: the message is gone`);
  raise.tell('The message is gone');
}

/**
 * Copy Message: the whole Entry on the clipboard, then the Note "Message
 * copied". A failure is an Event, as for Copy Link (ADR 0060).
 */
export function copyMessage(
  entry: Entry,
  from: { conversation: string | null; read: EntryRead | null },
  raise: Pick<Raise, 'tell' | 'fail'>,
): void {
  say(`Copy Message: Entry ${entry.index}${entry.clipped === null ? '' : ', read whole first'}`);
  void wholeText(entry, from.conversation, from.read)
    .then((text) => Clipboard.setStringAsync(text))
    .then(
      () => raise.tell('Message copied'),
      (error: unknown) => {
        say(`could not copy Entry ${entry.index}: ${describeError(error)}`);
        raise.fail({ title: 'Could not copy the message', reason: describeError(error) });
      },
    );
}
