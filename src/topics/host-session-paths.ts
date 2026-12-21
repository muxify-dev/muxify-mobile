/**
 * The Session Paths of a Host as its Host Server ranks them, and the visit
 * that ranks a folder. The rows come in the Host's order; the phone keeps it.
 */
import { answerOrThrow, hostDoor, type ServerConnections } from '@/ssh/host-call';
import type { Host } from '@/storage/records';
import { appConnections } from '@/tmux/ssh-connection';

import type { TopicId } from './environment';
import { parseSessionPathRows, parseSessionPaths, type SessionPathChoice, type SessionPathRow } from './session-paths';

/**
 * The Session Paths and Worktrees of the Host, with no Topic, for Go to:
 * `session_paths { query }`, or `session_paths {}` for an empty field. The
 * Host ranks them: for text with the Mac's match, with none by last visit,
 * newest first. A refusal, or a Host in Sessions only, throws with the reason.
 */
export async function rankedSessionPaths(
  host: Host,
  query: string,
  connections: ServerConnections = appConnections(),
  signal?: AbortSignal,
): Promise<SessionPathRow[]> {
  const text = query.trim();
  return answerOrThrow(await hostDoor(connections).read(host, { session_paths: text === '' ? {} : { query: text } }, parseSessionPathRows, signal));
}

/** The folder choices of one Topic, for Add a Session: `session_paths { topic }`. It throws as `rankedSessionPaths` does. */
export async function topicSessionPaths(
  host: Host,
  topic: TopicId,
  connections: ServerConnections = appConnections(),
  signal?: AbortSignal,
): Promise<SessionPathChoice[]> {
  return answerOrThrow(await hostDoor(connections).read(host, { session_paths: { topic } }, (answer) => parseSessionPaths(answer, topic), signal));
}
