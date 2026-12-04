import { useCallback, useEffect, useMemo } from 'react';

import { useHostRead, type HostReadHandle } from '@/hooks/use-host-read';
import { cancelOnAbort } from '@/ssh/host-server-channel';
import type { HostServer } from '@/ssh/host-server';

import { parseConversationEntries, type ConversationEntries } from './conversation';
import type { ConversationState } from './conversation-store';

/** The most Entries of one `conversation_entries` range (desktop `ConversationFeed.rangeCount`). */
export const PAGE = 200;

/**
 * A `conversation_entries` request. It names the conversation by the id of
 * its `head`, never the Pane, so that a `/clear` between the ask and the
 * answer cannot mix two conversations.
 */
export type EntriesRequest =
  | { conversation: string; from: number; to: number }
  /** One Entry with its text up to 8 MiB: `clipped` stays set when the text is longer. */
  | { conversation: string; index: number; whole: true };

/** Reads Entries from the Host. It cancels its Host Server call when `signal` aborts. */
export type EntryRead = (request: EntriesRequest, signal: AbortSignal) => Promise<ConversationEntries>;

/** The Entries a Host Server sends for `request`, as a Host Read (ADR 0040). */
export function entryReader(server: HostServer): EntryRead {
  return async (request, signal) => parseConversationEntries(await cancelOnAbort(server.request({ conversation_entries: request }), signal));
}

/** The page before the first Entry held: at most `PAGE` Entries, or null when the first held is Entry 0 or none is held. */
export function olderRange(conversation: Pick<ConversationState, 'entries'>): { from: number; to: number } | null {
  const first = conversation.entries[0];
  if (first === undefined || first.index === 0) return null;
  return { from: Math.max(0, first.index - PAGE), to: first.index - 1 };
}

/** The paging of a Chat View: the read of the page before the first Entry held. */
export interface OlderEntries extends Pick<HostReadHandle<string, ConversationEntries>, 'isPending' | 'error'> {
  /** Whether Entries before the first one held exist. */
  hasOlder: boolean;
  /** Asks for the page before the first Entry held, unless a read runs or the last one failed. */
  more(): void;
  /** Asks for the failed page again. */
  retry(): void;
}

/** The key of one page read: its last index and its conversation. */
const pageKey = (conversation: string, to: number) => `${to} ${conversation}`;

/**
 * Reads older Entries of `conversation` page by page, as one Host Read, and
 * gives each answer to `onOlder`. A `head` reset (a new conversation id)
 * stops the read that runs and drops its answer.
 */
export function useOlderEntries(
  conversation: Pick<ConversationState, 'id' | 'entries'>,
  read: EntryRead | null,
  onOlder: (id: string, page: ConversationEntries) => void,
): OlderEntries {
  const page = useHostRead<string, ConversationEntries>({
    read: (key, signal) => {
      const space = key.indexOf(' ');
      const to = Number(key.slice(0, space));
      const id = key.slice(space + 1);
      if (read === null) return Promise.reject(new Error('No Host Server to read from'));
      return read({ conversation: id, from: Math.max(0, to - PAGE + 1), to }, signal);
    },
  });
  const { id } = conversation;
  const range = olderRange(conversation);
  const { forget } = page;
  useEffect(() => forget, [id, forget]);

  const deliver = useCallback((key: string) => (answer: ConversationEntries) => onOlder(key.slice(key.indexOf(' ') + 1), answer), [onOlder]);
  const more = useCallback(() => {
    if (id === null || range === null || read === null || page.isPending || page.error !== null) return;
    const key = pageKey(id, range.to);
    page.ask(key);
    page.whenAnswered(deliver(key));
  }, [id, range, read, page, deliver]);
  const retry = useCallback(() => {
    const key = page.error?.key;
    if (key === undefined) return;
    page.retry();
    page.whenAnswered(deliver(key));
  }, [page, deliver]);

  return useMemo(
    () => ({ isPending: page.isPending, error: page.error, hasOlder: range !== null, more, retry }),
    [page.isPending, page.error, range, more, retry],
  );
}
