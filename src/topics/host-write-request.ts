import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { outboxOf } from '@/outbox/outbox';
import { hostDoor, type ServerConnections, type WriteRequest } from '@/ssh/host-call';
import { HostServerError } from '@/ssh/host-server';
import type { Host } from '@/storage/records';
import { appConnections } from '@/tmux/ssh-connection';

import type { BoardSessionId, SessionId, TopicId } from './environment';
import { REQUEST_MISMATCH_ERROR, type RequestId, type UnknownOutcome } from './request';

/** The version of MuxifyCore's `EnvironmentRequest` that the phone sends. */
const ENVIRONMENT_VERSION = 2;

/** One case of MuxifyCore's `EnvironmentCommand`, as JSON: `{ "<case>": { … } }`. */
export type EnvironmentCommand = Readonly<Record<string, unknown>>;

/**
 * What a write acts on, MuxifyCore's `EnvironmentTarget`: an open Topic, a
 * tmux Session or Window by tmux's own id (`$3`, `@5`), or a Board Session by
 * its id, which names a Dormant one.
 */
export type WriteTarget =
  | { topic: TopicId }
  | { session: SessionId }
  | { window: string }
  | { board_session: BoardSessionId };

/** One Host Write as the Host Server takes it: the command, what it acts on, and its Request id. */
export interface EnvironmentWrite {
  command: EnvironmentCommand;
  /** None for a command that takes no target, such as `create`. */
  target?: WriteTarget;
  request: RequestId;
}

/** What one Host Write came to: the Host's answer, its refusal, or a Request in doubt. */
export type EnvironmentAnswer =
  | { kind: 'answered'; answer: unknown }
  /** `failureKind` is the `kind` of the Host's `topic_failure`, such as `topic_unavailable` for a card that is gone. */
  | { kind: 'failed'; error: string; failureKind?: string }
  | UnknownOutcome;

const say = speakingAs(deviceLog(), 'topic');

/** The `environment` request of a write: a typed `EnvironmentRequest` with its Request id. */
export function environmentRequest(write: EnvironmentWrite): WriteRequest {
  return {
    environment: {
      version: ENVIRONMENT_VERSION,
      command: write.command,
      ...(write.target === undefined ? {} : { target: wireTarget(write.target) }),
      request: write.request,
    },
  };
}

/** The Lane target of a write: what it acts on, as one string. */
function laneTargetOf(target: WriteTarget | undefined): string {
  if (target === undefined) return 'host';
  if ('topic' in target) return `topic:${target.topic}`;
  if ('session' in target) return `session:${target.session}`;
  if ('window' in target) return `window:${target.window}`;
  return `board_session:${target.board_session}`;
}

function wireTarget(target: WriteTarget): object {
  return 'topic' in target ? { topic: { id: target.topic } } : target;
}

/**
 * Sends one Host Write as an `environment` request on the Host's Host Server,
 * and turns its end into what the screens know. `sending` hears the moment it
 * leaves the phone.
 *
 * - A refusal (`failed`, with a `topic_failure`) is failed with the Host's
 *   message. A Request in doubt is unknown with the Host's words.
 * - A clash of the id with other arguments is a phone bug: it is logged and
 *   fails with a plain reason.
 * - The write goes into the write Lane of the Host's Outbox. When the channel
 *   ends before the `end`, the Lane sends the same request, with the same
 *   Request id, one more time to the next Host Server of the Host: the one
 *   that starts again on the Connection, or the one of a new Connection. The
 *   Host applies the Request one time and answers the second send with the
 *   end of the first. With no answer to that either, it throws
 *   `WriteOutcomeUnknown`. See ADR 0021 and 0098.
 * - A failure before the request went out, such as a Connection that does not
 *   open or a Host in Sessions only, is thrown as it is: nothing reached the
 *   Host.
 */
export async function sendEnvironment(
  host: Host,
  write: EnvironmentWrite,
  sending: () => void = () => {},
  connections: ServerConnections = appConnections(),
): Promise<EnvironmentAnswer> {
  const payload = environmentRequest(write);
  try {
    const answer = await outboxOf(host).send({
      kind: 'write',
      target: laneTargetOf(write.target),
      write: payload,
      via: hostDoor(connections),
      sending,
    });
    return { kind: 'answered', answer };
  } catch (error) {
    if (!(error instanceof HostServerError)) throw error;
    return refusal(host, write, error);
  }
}

/** What an `end` with an error means for a write. Each of them answers that the Host has the Request. */
function refusal(host: Host, write: EnvironmentWrite, error: HostServerError): EnvironmentAnswer {
  const kind = (error.topic_failure as { kind?: unknown } | undefined)?.kind;
  if (kind === 'request_in_doubt') return { kind: 'unknown', message: error.message };
  if (kind === 'request_clash') {
    say(`phone bug: ${host.displayName} refused Request ${write.request}, which came before with other arguments: ${error.message}`);
    return { kind: 'failed', error: REQUEST_MISMATCH_ERROR };
  }
  return { kind: 'failed', error: error.message, ...(typeof kind === 'string' ? { failureKind: kind } : {}) };
}
