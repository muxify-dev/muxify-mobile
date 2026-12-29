import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { HostWrite } from '@/domain/host-write';
import { useHostWrites, type HostWriteRun } from '@/hooks/use-host-write';
import { outboxOf } from '@/outbox/outbox';
import { HostServerError } from '@/ssh/host-server';
import { hostDoor, type ServerConnections, type WriteRequest } from '@/ssh/host-call';
import { intentAfter, intentFor, type Intent, type RequestId } from '@/topics/request';
import { appConnections } from '@/tmux/ssh-connection';

import type { Approval } from './conversation';
import type { QuestionAnswers } from './question-picks';

const say = speakingAs(deviceLog(), 'chat');

/** What the user answered on a card: one of the Approval's options, with its text, or an answer to each of its questions. */
export type AnswerPick =
  | { kind: 'option'; option: string; text: string | null }
  | ({ kind: 'answers' } & QuestionAnswers);

/** Why the Host refused an answer because the Approval had closed: another answer won, or it closed another way. */
export type ClosedRefusal = 'answered' | 'stale';

/**
 * What the Host did with an answer: it won; the Approval had closed; or the
 * Host has no such Approval, which a watcher that has not found the hook yet
 * also says while the Approval is open.
 */
export type AnswerOutcome = { kind: 'won' } | { kind: 'closed'; refusal: ClosedRefusal } | { kind: 'unknown' };

/** The `answer` request of one pick, as the contract words it. */
export function answerRequest(approval: string, pick: AnswerPick, request: RequestId): WriteRequest {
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

/** The `ok` of an `answer`: `{}` when it won, `{error}` when the Host refused it. A refusal this phone does not know counts as stale. */
export function answerOutcome(ok: unknown): AnswerOutcome {
  const error = typeof ok === 'object' && ok !== null ? (ok as { error?: unknown }).error : undefined;
  if (error === undefined || error === null) return { kind: 'won' };
  if (error === 'unknown') return { kind: 'unknown' };
  return { kind: 'closed', refusal: error === 'answered' ? 'answered' : 'stale' };
}

/** What a card says when its Approval closed before the answer reached it: the answer that won came from there. */
export function closedLine(refusal: ClosedRefusal): string {
  return refusal === 'answered' ? 'Answered in the Chat View' : 'Answered in the terminal';
}

/** What a card says when the Host has no such Approval. The card stays: when the Approval closed, its `approval_closed` removes it. */
const UNKNOWN_LINE = 'Not answered: the Host does not have this Approval now. Try again, or answer in the terminal.';

/**
 * Where the answer of one card stands. `open`: nothing sent, or the last send
 * failed and the user may answer again. `sending`: an answer runs, and every
 * control is off. `won`: the Host took it, and the card waits for its
 * `approval_closed`; `option` is the option it picked, or null for answers to
 * questions. `closed`: the Host refused it because the Approval had
 * closed, and the card says where. `unsure`: the phone cannot know whether it
 * reached the Host, and the card offers Check (ADR 0020).
 */
export type CardAnswer =
  | { kind: 'open'; failure: string | null }
  | { kind: 'sending'; write: HostWrite }
  | { kind: 'won'; option: string | null }
  | { kind: 'closed'; line: string }
  | { kind: 'unsure'; write: HostWrite };

export interface ApprovalAnswers {
  readonly needsLink?: boolean;
  of(approval: string): CardAnswer;
  /**
   * Sends one answer to the Approval's hook. The first answer wins: a second
   * one, also from the same render, is ignored while the first runs or is
   * unsure, and after the Host took it or said the Approval closed. Returns
   * whether it went. `then` runs once, when the Host took the answer or said
   * the Approval closed, as an option with `to_terminal` switches the Pane to
   * its Terminal View; not when the answer failed or is unsure.
   */
  answer(approval: Approval, pick: AnswerPick, then?: () => void): boolean;
  /** Sends the unsure answer again, with its Request id: the Host answers with the end of the first send. */
  check(approval: string): void;
  /** The Host Write's words, for the card's progress and Check lines. */
  hostName: string | null;
}

interface Sent {
  pick: AnswerPick;
  intent: Intent;
  /** Runs when the Host took the answer or said the Approval closed. */
  then: () => void;
  /** False after the Host refused the pick: it keeps that end for the id, so a new send needs a new one. */
  reusable: boolean;
  /** The end that closes the card; an unknown Approval leaves the card open. */
  outcome: Exclude<AnswerOutcome, { kind: 'unknown' }> | null;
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
export function useApprovalAnswers(hostId: string, connections: ServerConnections = appConnections(), linked = true, canSend?: () => boolean): ApprovalAnswers {
  const available = useRef(linked);
  useLayoutEffect(() => { available.current = linked; }, [linked]);
  const writes = useHostWrites(hostId);
  const sent = useRef(new Map<string, Sent>());
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((version) => version + 1), []);

  // `held` is the answer as it was sent, so a late end never reads a pick that came after it.
  const deliver = useCallback(async (id: string, held: Sent, run: HostWriteRun) => {
    let ok: unknown;
    try {
      ok = await outboxOf(run.host).send({
        kind: 'write',
        target: `approval:${id}`,
        write: answerRequest(id, held.pick, held.intent.request),
        via: hostDoor(connections),
        sending: () => run.step('sending'),
      });
    } catch (error) {
      if (!(error instanceof HostServerError)) throw error;
      sent.current.set(id, { ...held, reusable: intentAfter(held.intent, { kind: 'failed' }) !== null });
      say(`answer to Approval ${id} failed: ${error.code}`);
      return run.refuse(`Not answered: ${error.message}`);
    }
    const outcome = answerOutcome(ok);
    say(`answer to Approval ${id}: ${outcome.kind === 'won' ? 'taken' : `refused, ${outcome.kind === 'closed' ? outcome.refusal : 'unknown'}`}`);
    if (outcome.kind === 'unknown') {
      sent.current.set(id, { ...held, reusable: false });
      return run.refuse(UNKNOWN_LINE);
    }
    sent.current.set(id, { ...held, outcome });
    changed();
    held.then();
  }, [connections, changed]);

  const answer = useCallback((approval: Approval, pick: AnswerPick, then: () => void = () => {}) => {
    const held = sent.current.get(approval.id);
    // `busy` reads the write as the last tap left it, not as this render saw it.
    if (!available.current || canSend?.() === false) return false;
    if (writes.busy(approval.id) || held?.outcome) return false;
    // The same pick sent again after a break keeps its Request id, so a send that reached the Host finds its first end.
    const intent = intentFor(held?.reusable ? held.intent : null, JSON.stringify(pick));
    const next: Sent = { pick, intent, then, reusable: true, outcome: null };
    sent.current.set(approval.id, next);
    say(`answers Approval ${approval.id} (${approval.kind ?? 'unknown kind'}) with ${pickName(pick)}`);
    void writes.send(approval.id, (run) => deliver(approval.id, next, run), { placeholder: { kind: 'row', row: approval.id, doing: 'Answering' } });
    return true;
  }, [writes, deliver, canSend]);

  const check = useCallback((id: string) => {
    const held = sent.current.get(id);
    if (!held || !available.current || canSend?.() === false) return;
    say(`checks the answer to Approval ${id}`);
    void writes.check(id, (run) => deliver(id, held, run));
  }, [writes, deliver, canSend]);

  const of = useCallback((id: string): CardAnswer => {
    const write = writes.state(id);
    const held = sent.current.get(id);
    if (write.kind === 'running') return { kind: 'sending', write };
    if (write.kind === 'unsure') return { kind: 'unsure', write };
    if (held?.outcome?.kind === 'won') return { kind: 'won', option: held.pick.kind === 'option' ? held.pick.option : null };
    if (held?.outcome?.kind === 'closed') return { kind: 'closed', line: closedLine(held.outcome.refusal) };
    return { kind: 'open', failure: write.kind === 'failed' ? write.reason : null };
    // `version` counts the ends kept in `sent`, so a new end makes a new reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writes, version]);

  return useMemo(() => ({ of, answer, check, needsLink: !linked, hostName: writes.hostName }), [of, answer, check, linked, writes.hostName]);
}
