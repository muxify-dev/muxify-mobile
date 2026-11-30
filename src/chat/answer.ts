import { useCallback, useMemo, useRef, useState } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { HostWrite } from '@/domain/host-write';
import { useHostWrites, type HostWriteRun } from '@/hooks/use-host-write';
import { HostServerError } from '@/ssh/host-server';
import { sendWithResend, type ServerConnections } from '@/topics/host-write-request';
import { intentAfter, intentFor, type Intent, type RequestId } from '@/topics/request';
import { appConnections } from '@/tmux/ssh-connection';

import type { Approval, ApprovalClosedBy } from './conversation';
import type { QuestionAnswers } from './question-picks';

const say = speakingAs(deviceLog(), 'chat');

/** What the user answered on a card: one of the Approval's options, with its text, or an answer to each of its questions. */
export type AnswerPick =
  | { kind: 'option'; option: string; text: string | null }
  | ({ kind: 'answers' } & QuestionAnswers);

/** Why the Host did not take an answer: another answer won, the Approval closed another way, or it never was. */
export type AnswerRefusal = 'answered' | 'stale' | 'unknown';

/** What the Host did with an answer. */
export type AnswerOutcome = { kind: 'won' } | { kind: 'refused'; refusal: AnswerRefusal };

/** The `answer` request of one pick, as the contract words it. */
export function answerRequest(approval: string, pick: AnswerPick, request: RequestId): object {
  const other = pick.kind === 'answers' && Object.keys(pick.other).length > 0 ? { other: pick.other } : {};
  return {
    answer: {
      request,
      approval,
      option: pick.kind === 'option' ? pick.option : null,
      answers: pick.kind === 'answers' ? pick.picks : null,
      ...other,
      text: pick.kind === 'option' ? pick.text : null,
    },
  };
}

const REFUSALS: readonly AnswerRefusal[] = ['answered', 'stale', 'unknown'];

/** The `ok` of an `answer`: `{}` when it won, `{error}` when the Host refused it. A refusal this phone does not know counts as stale. */
export function answerOutcome(ok: unknown): AnswerOutcome {
  const error = typeof ok === 'object' && ok !== null ? (ok as { error?: unknown }).error : undefined;
  if (error === undefined || error === null) return { kind: 'won' };
  return { kind: 'refused', refusal: REFUSALS.find((each) => each === error) ?? 'stale' };
}

/** What a card says when its Approval closed before the answer reached it: the answer that won came from there. */
export function closedLine(refusal: AnswerRefusal): string {
  return refusal === 'answered' ? 'Answered in the Chat View' : 'Answered in the terminal';
}

/** What the card of an Approval that closed shows in the moment before it goes, by who closed it. */
export function closedByLine(by: ApprovalClosedBy | null): string {
  return by === 'chat' ? 'Answered in the Chat View' : 'Answered in the terminal';
}

/**
 * Where the answer of one card stands. `open`: nothing sent, or the last send
 * failed and the user may answer again. `sending`: the tapped option, or
 * null for "Send answers", spins and every other option is off. `won`: the
 * Host took it, and the card waits for its `approval_closed`. `closed`: the
 * Host refused it because the Approval had closed, and the card says where.
 * `unsure`: the phone cannot know whether it reached the Host, and the card
 * offers Check (ADR 0020).
 */
export type CardAnswer =
  | { kind: 'open'; failure: string | null }
  | { kind: 'sending'; option: string | null; write: HostWrite }
  | { kind: 'won' }
  | { kind: 'closed'; line: string }
  | { kind: 'unsure'; write: HostWrite };

export interface ApprovalAnswers {
  of(approval: string): CardAnswer;
  /**
   * Sends one answer to the Approval's hook, ignored while one runs for it or
   * is unsure. `then` runs when the Host's end came, as an option with
   * `to_terminal` switches the Pane to its Terminal View.
   */
  answer(approval: Approval, pick: AnswerPick, then?: () => void): void;
  /** Sends the unsure answer again, with its Request id: the Host answers with the end of the first send. */
  check(approval: string): void;
  /** The Host Write's words, for the card's progress and Check lines. */
  hostName: string | null;
}

interface Sent {
  pick: AnswerPick;
  intent: Intent;
  /** False after the Host refused the pick as wrong: it keeps that end for the id, so a new send needs a new one. */
  reusable: boolean;
  outcome: AnswerOutcome | null;
}

/** The option id that a log line names for a pick: never a label, a body or a typed text. */
const pickName = (pick: AnswerPick) => (pick.kind === 'option' ? `option ${pick.option}` : `answers to ${Object.keys({ ...pick.picks, ...pick.other }).join(', ')}`);

/**
 * The answers of a Pane's Approval cards, each a Host Write with a Request id
 * (ADR 0020, 0021): a Connection that drops while it runs sends it once more
 * with the same id to the next Host Server, and the Host's Request ledger
 * applies it once. The Log gets the Approval id, the option ids and the end,
 * never a title, a body or a typed text.
 */
export function useApprovalAnswers(hostId: string, connections: ServerConnections = appConnections()): ApprovalAnswers {
  const writes = useHostWrites(hostId);
  const sent = useRef(new Map<string, Sent>());
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((version) => version + 1), []);

  const attempt = useCallback((id: string, then: () => void) => async (run: HostWriteRun) => {
    const held = sent.current.get(id)!;
    let ok: unknown;
    try {
      ok = await sendWithResend(run.host, answerRequest(id, held.pick, held.intent.request), () => run.step('sending'), connections);
    } catch (error) {
      if (!(error instanceof HostServerError)) throw error;
      sent.current.set(id, { ...held, reusable: intentAfter(held.intent, { kind: 'failed' }) !== null });
      say(`answer to Approval ${id} failed: ${error.code}`);
      return run.refuse(`Not answered: ${error.message}`);
    } finally {
      then();
    }
    const outcome = answerOutcome(ok);
    say(`answer to Approval ${id}: ${outcome.kind === 'won' ? 'taken' : `refused, ${outcome.refusal}`}`);
    sent.current.set(id, { ...held, outcome });
    changed();
  }, [connections, changed]);

  const answer = useCallback((approval: Approval, pick: AnswerPick, then: () => void = () => {}) => {
    const write = writes.state(approval.id);
    const held = sent.current.get(approval.id);
    if (write.kind === 'running' || write.kind === 'unsure' || held?.outcome) return;
    // The same pick sent again after a break keeps its Request id, so a send that reached the Host finds its first end.
    const key = JSON.stringify(pick);
    const intent = intentFor(held?.reusable ? held.intent : null, key);
    sent.current.set(approval.id, { pick, intent, reusable: true, outcome: null });
    say(`answers Approval ${approval.id} (${approval.kind ?? 'unknown kind'}) with ${pickName(pick)}`);
    void writes.send(approval.id, attempt(approval.id, then));
  }, [writes, attempt]);

  const check = useCallback((id: string) => {
    if (!sent.current.has(id)) return;
    say(`checks the answer to Approval ${id}`);
    void writes.check(id, attempt(id, () => {}));
  }, [writes, attempt]);

  const of = useCallback((id: string): CardAnswer => {
    const write = writes.state(id);
    const held = sent.current.get(id);
    if (write.kind === 'running') return { kind: 'sending', option: held?.pick.kind === 'option' ? held.pick.option : null, write };
    if (write.kind === 'unsure') return { kind: 'unsure', write };
    if (held?.outcome?.kind === 'won') return { kind: 'won' };
    if (held?.outcome?.kind === 'refused') return { kind: 'closed', line: closedLine(held.outcome.refusal) };
    return { kind: 'open', failure: write.kind === 'failed' ? write.reason : null };
    // `version` counts the ends kept in `sent`, so a new end makes a new reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writes, version]);

  return useMemo(() => ({ of, answer, check, hostName: writes.hostName }), [of, answer, check, writes.hostName]);
}
