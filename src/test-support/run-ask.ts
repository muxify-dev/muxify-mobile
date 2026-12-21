import type { HostWriteStep } from '@/domain/host-write';
import type { Host } from '@/storage/records';
import type { PendingRun } from '@/hooks/use-pending-action';
import { local, type Ask } from '@/topics/ask';
import { InDoubt, Refusal, runAsk, type AskIo, type Outcome } from '@/topics/run-ask';

/** Drives an `Ask` as a Pending Action does, against the Host `host`, and gives how it ended and the steps it went through. */
export async function driveAsk<A>(
  ask: Ask<A>,
  host: Host | undefined,
  io: Partial<AskIo> = {},
): Promise<Outcome<A> & { steps: HostWriteStep[] }> {
  const steps: HostWriteStep[] = [];
  const outcome = await runAsk(ask, {
    host: async () => host,
    step: (next) => steps.push(next),
    gone: () => false,
    intent: { current: null },
    ...io,
  });
  return { ...outcome, steps };
}

/** The answer of a Host Call that ended answered. A test that expects an answer gets a clear failure when there is none. */
export function answerOf<A>(end: { kind: string; reason?: string; answer?: A }): A {
  if (end.kind !== 'answered') throw new Error(`the Host Call ended ${end.kind}: ${end.reason ?? ''}`);
  return end.answer as A;
}

/** The run of a test that ends by hand as one local step: its `refuse` and `unsure` end the run, as a Stop does. */
export function fromClosure<A>(run: (run: PendingRun) => Promise<A>): Ask<A> {
  return local('connecting', ({ gone, step }) => run({
    gone,
    step,
    refuse: (reason, fields) => { throw new Refusal(reason, fields); },
    unsure: (reason) => { throw new InDoubt(reason); },
  }));
}
