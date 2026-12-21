import { parseConversationEntries } from '@/chat/conversation';
import type { EntryRead } from '@/chat/older-entries';

import { answerOrThrow, callsOn } from './host-call';
import type { HostServer } from './host-server';

/** The Entries a Host Server sends for `request`, as a Host Read (ADR 0040). */
export function entryReader(server: HostServer): EntryRead {
  const calls = callsOn(server);
  return async (request, signal) => answerOrThrow(await calls.read({ conversation_entries: request }, parseConversationEntries, signal));
}
