/**
 * Drives an `Ask` (`ask.ts`) to its end, with no React. A Pending Action's
 * runner calls it; so does a test. Every way an ask can end comes back as a
 * `HostWriteEnd`, and a Host Read that failed comes back as its typed
 * `ReadEnd`: only code outside the asks (a `LocalAsk`'s own work, a connection
 * that broke) throws, and `endOfThrow` says what that came to.
 */
import type { HostWriteEnd, HostWriteStep } from '@/domain/host-write';
import type { ServerConnections } from '@/ssh/host-call';
import type { Host } from '@/storage/records';
import { describeConnectionFailure } from '@/tmux/disconnect-reason';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

import type { Ask, ChangeAsk, ChangeResult, Stop, WriteSpec } from './ask';
import { sendEnvironment, type EnvironmentAnswer } from './host-write-request';
import { placed } from './place-after';
import { intentAfter, intentFor, WriteOutcomeUnknown, type Intent } from './request';

/** Ends a run as failed. For code that still ends a run by throwing; an `Ask` returns a `Stop`. */
export class Refusal extends Error {
  constructor(readonly reason: string, readonly fields?: Readonly<Record<string, string>>) {
    super(reason);
  }
}

/** Ends a run as unsure. For code that still ends a run by throwing; an `Ask` returns a `Stop`. */
export class InDoubt extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** How a run that threw ended: refused, unknown, or a break that the step decides. */
export function endOfThrow(error: unknown): HostWriteEnd {
  if (error instanceof Refusal) return { kind: 'refused', reason: error.reason, fields: error.fields };
  if (error instanceof InDoubt) return { kind: 'unknown', reason: error.reason };
  if (error instanceof WriteOutcomeUnknown) {
    const reason = describeConnectionFailure(error.cause);
    return { kind: 'unknown', reason: error.resent ? `${reason} It did not answer a second send of the same Request either.` : reason };
  }
  return { kind: 'threw', reason: describeConnectionFailure(error) };
}

/** How an ask ended, and what it gave when it ended done. */
export interface Outcome<A> {
  end: HostWriteEnd;
  value?: A;
}

/** What a run needs from the screen that started it. */
export interface AskIo {
  /** The saved Host the asks go to, or undefined when it is no longer saved. */
  host(): Promise<Host | undefined>;
  step(next: HostWriteStep): void;
  /** Whether the screen that started the run is gone. */
  gone(): boolean;
  /** The Intent that a Try again of the same Change keeps. The run moves it. */
  intent: { current: Intent | null };
  signal?: AbortSignal;
  connections?: ServerConnections;
}

const say = speakingAs(deviceLog(), 'topic');

export const NO_HOST = 'This Host is no longer saved.';

export async function runAsk<A>(ask: Ask<A>, io: AskIo): Promise<Outcome<A>> {
  try {
    return await drive(ask, io);
  } catch (error) {
    return { end: endOfThrow(error) };
  }
}

const done = <A,>(value: A): Outcome<A> => ({ end: { kind: 'done' }, value });

const stopped = (stop: Stop): Outcome<never> => ({
  end: stop.end === 'refused' ? { kind: 'refused', reason: stop.reason, ...(stop.fields ? { fields: stop.fields } : {}) } : { kind: 'unknown', reason: stop.reason },
});

async function drive<A>(ask: Ask<A>, io: AskIo): Promise<Outcome<A>> {
  switch (ask.kind) {
    case 'value':
      return done(ask.value);
    case 'stop':
      return stopped(ask);
    case 'local': {
      const host = await io.host();
      io.step(ask.step);
      const result = await ask.run({ gone: io.gone, host, step: io.step });
      return isStop(result) ? stopped(result) : done(result);
    }
    case 'read': {
      const host = await io.host();
      if (!host) return stopped({ kind: 'stop', end: 'refused', reason: NO_HOST });
      const end = await ask.read(host, io.signal);
      // A failed read ends the action as a typed end, with no throw: the step decides if it is a refusal or doubt.
      return end.kind === 'answered' ? done(end.answer) : { end: { kind: 'threw', reason: end.reason } };
    }
    case 'change':
      return change(ask, io);
    case 'then': {
      const first = await drive(ask.first, io);
      if (first.end.kind !== 'done') return { end: first.end };
      const host = await io.host();
      if (!host) return stopped({ kind: 'stop', end: 'refused', reason: NO_HOST });
      return drive(ask.next(first.value as never, host), io);
    }
  }
}

const isStop = (value: unknown): value is Stop => typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'stop';

async function change<A>(ask: ChangeAsk<A>, io: AskIo): Promise<Outcome<A>> {
  const host = await io.host();
  if (!host) return stopped({ kind: 'stop', end: 'refused', reason: NO_HOST });
  const held = intentFor(io.intent.current, ask.key);
  const spec = held.sent ?? await firstWrite(ask, host);
  if (isStop(spec)) return stopped(spec);
  const intent = { ...held, sent: spec };
  io.intent.current = intent;
  const answer = await sendEnvironment(host, { command: spec.command, target: spec.target, request: intent.request }, () => {
    const reason = ask.unlessGone?.();
    if (reason !== undefined) throw new Refusal(reason);
    io.step('sending');
  }, io.connections);
  const result = resultOf(answer, ask.parse);
  if (ask.label !== undefined) say(describeEnd(host.displayName, ask.label, result));
  io.intent.current = intentAfter(intent, { kind: result.kind === 'refused' ? 'failed' : result.kind });
  if (ask.lenient) return done(result as unknown as A);
  switch (result.kind) {
    case 'changed':
      return done(result.value as A);
    case 'refused':
      return { end: { kind: 'refused', reason: result.reason } };
    case 'in-doubt':
      return { end: { kind: 'unknown', reason: result.reason } };
  }
}

async function firstWrite(ask: ChangeAsk<unknown>, host: Host): Promise<WriteSpec | Stop> {
  const spec = await ask.write(host);
  return isStop(spec) ? spec : { ...spec, command: await placed(host, spec.command) };
}

/** The Host's answer to a Change, with its answer read. The Host made the change even when the answer cannot be read. */
export function resultOf(answer: EnvironmentAnswer, parse: (answer: unknown) => unknown): ChangeResult<unknown> {
  switch (answer.kind) {
    case 'unknown':
      return { kind: 'in-doubt', reason: answer.message };
    case 'failed':
      return { kind: 'refused', reason: answer.error, ...(answer.failureKind === undefined ? {} : { failureKind: answer.failureKind }) };
    case 'answered':
      try {
        return { kind: 'changed', value: parse(answer.answer) };
      } catch (error) {
        return { kind: 'refused', reason: `Could not read the answer of the Host: ${error instanceof Error ? error.message : String(error)}` };
      }
  }
}

function describeEnd(host: string, label: string, result: ChangeResult<unknown>): string {
  switch (result.kind) {
    case 'changed':
      return `${host} did ${label}`;
    case 'refused':
      return `${host} refused ${label}: ${result.reason}`;
    case 'in-doubt':
      return `${host} did not finish ${label}, which may have happened: ${result.reason}`;
  }
}
