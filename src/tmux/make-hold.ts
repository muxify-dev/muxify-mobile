/**
 * The keys typed while a split or a New Window is being made, as a value and
 * one function, and which loading Pane is in front.
 *
 * Between the tap and the answer of tmux, the Pane the user will type into
 * does not exist yet, and the Pane that is on screen is the one about to lose
 * the keyboard. A key typed then is for the new Pane. So it waits here, and
 * `stepMakes` says where it goes when the verb ends: into the new Pane's Lane,
 * or, when the verb never made a Pane, to a loss notice for the original Pane.
 * The user can go back to a real Pane while the new one loads. The keys are
 * for that Pane then, and it stays in front when tmux makes the new one.
 *
 * No clock, no promise and no tmux words in here: the Attach feeds the events
 * in and runs the effects.
 */
import type { Key, Typed } from '@/outbox/key-lane';
import type { VerbFate } from '@/outbox/verb-lane';

/** One tap that has not ended yet, or whose new Pane the Topology has not listed yet. */
export type MakeHold = {
  readonly id: number;
  /** The Pane that the new one comes out of: the user goes back to it, and the keys of a refused tap wait there. */
  readonly from: string;
  /** The tap whose loading Pane was in front at this tap. Its Pane becomes `from` when tmux makes it. */
  readonly after: number | null;
  readonly verb: 'split' | 'new-window';
} & (
  /** Waiting for tmux. Keys typed now are kept. */
  | { readonly kind: 'open'; readonly keys: readonly Typed[] }
  /**
   * tmux made `paneId`, and the Topology does not list it yet, so the Attach
   * does not know it as the active Pane. Keys typed now go straight to it.
   */
  | { readonly kind: 'routed'; readonly paneId: string }
);

/** The taps that have not ended, and what the user looks at while they wait. */
export interface Makes {
  readonly holds: readonly MakeHold[];
  /** The tap whose loading Pane is in front and takes the keys. Null: a real Pane is in front. */
  readonly front: number | null;
  /** The real Pane in front while taps wait. tmux makes each new Pane active, and this one must stay. */
  readonly stay: string | null;
}

export type MakeEvent =
  /** The user tapped a verb in `from`, the active Pane. Taps come in the order they are made. */
  | { readonly kind: 'tapped'; readonly id: number; readonly from: string; readonly verb: MakeHold['verb'] }
  /** A key for the loading Pane in front. */
  | { readonly kind: 'typed'; readonly key: Key; readonly at: number }
  /** The user swiped from what is in front, over the real Pane `active` or its loading Panes. */
  | { readonly kind: 'swiped'; readonly to: 'back' | 'ahead'; readonly active: string }
  /** The user pressed the loading Pane of tap `id`. */
  | { readonly kind: 'pressed'; readonly id: number }
  /** The user chose a real Pane. */
  | { readonly kind: 'picked'; readonly paneId: string }
  /** The verb of tap `id` ended. `listed`: the Topology already lists the Pane it made. */
  | { readonly kind: 'settled'; readonly id: number; readonly fate: VerbFate; readonly listed: boolean }
  /** The Topology lists these Panes now. A Pane it lists is the active Pane's business again. */
  | { readonly kind: 'listed'; readonly panes: ReadonlySet<string> }
  /** The active Pane is known again: the Topology was read after the verbs, or the user picked a Pane. */
  | { readonly kind: 'known' };

export type MakeEffect =
  /** The new Pane's Lane takes these keys, in order. */
  | { readonly kind: 'send'; readonly paneId: string; readonly keys: readonly Typed[] }
  /** No Pane was made: these keys wait on the Pane they were typed in, for the user to decide. */
  | { readonly kind: 'park'; readonly paneId: string; readonly keys: readonly Typed[] }
  /** tmux went to a new Pane that the user does not look at: it must go back to this one. */
  | { readonly kind: 'stay'; readonly paneId: string };

export const NO_MAKES: Makes = { holds: [], front: null, stay: null };

export function stepMakes(makes: Makes, event: MakeEvent): { makes: Makes; effects: MakeEffect[] } {
  const { holds, front, stay } = makes;
  const same = { makes, effects: [] };
  switch (event.kind) {
    case 'tapped': {
      const { id, from, verb } = event;
      const ahead = holds.find((hold) => hold.id === front);
      const hold: MakeHold = { kind: 'open', id, from: ahead?.from ?? from, after: ahead?.id ?? null, verb, keys: [] };
      return { makes: { holds: [...holds, hold], front: id, stay: null }, effects: [] };
    }

    case 'typed': {
      const hold = holds.find((each) => each.id === front);
      if (!hold) return same;
      const typed: Typed = { ...event.key, typedAt: event.at };
      if (hold.kind === 'routed') return { makes, effects: [{ kind: 'send', paneId: hold.paneId, keys: [typed] }] };
      const next = { ...hold, keys: appended(hold.keys, typed) };
      return { makes: { ...makes, holds: holds.map((each) => (each === hold ? next : each)) }, effects: [] };
    }

    case 'swiped': {
      // A New Window goes to another Window, which has no way back to a Pane here.
      if (holds.some((hold) => hold.verb === 'new-window')) return same;
      const hold = holds.find((each) => each.id === front);
      const beside = holds.filter((each) => each.kind === 'open' && each.from === (hold?.from ?? event.active));
      if (event.to === 'ahead') {
        const next = beside.find((each) => !hold || each.id > hold.id);
        return next ? { makes: { holds, front: next.id, stay: null }, effects: [] } : same;
      }
      if (!hold) return same;
      const previous = beside.filter((each) => each.id < hold.id).at(-1);
      if (previous) return { makes: { ...makes, front: previous.id }, effects: [] };
      // tmux can be at a new Pane by now: the one of this tap, or of an earlier tap that the user went back from.
      const moved = hold.kind === 'routed' || event.active !== hold.from;
      return { makes: { holds, front: null, stay: hold.from }, effects: moved ? [{ kind: 'stay', paneId: hold.from }] : [] };
    }

    case 'pressed':
      return holds.some((hold) => hold.id === event.id && hold.kind === 'open')
        ? { makes: { holds, front: event.id, stay: null }, effects: [] } : same;

    case 'picked':
      if (holds.length === 0 || holds.some((hold) => hold.verb === 'new-window')) return same;
      return { makes: { holds, front: null, stay: event.paneId }, effects: [] };

    case 'settled': {
      const hold = holds.find((each) => each.id === event.id);
      if (hold?.kind !== 'open') return same;
      const { fate } = event;
      if (fate.kind !== 'made') {
        const rest = holds.map((each) => (each.after === hold.id ? { ...each, after: hold.after } : each));
        return {
          makes: without({ ...makes, holds: rest }, hold.id, hold.from),
          effects: hold.keys.length > 0 ? [{ kind: 'park', paneId: hold.from, keys: hold.keys }] : [],
        };
      }
      const { paneId } = fate;
      const { id, from, after, verb } = hold;
      const next = holds.map((each): MakeHold => {
        if (each === hold) return { kind: 'routed', id, from, after, verb, paneId };
        return each.after === id ? { ...each, from: paneId, after: null } : each;
      });
      const effects: MakeEffect[] = hold.keys.length > 0 ? [{ kind: 'send', paneId, keys: hold.keys }] : [];
      if (stay !== null) effects.push({ kind: 'stay', paneId: stay });
      const settled = { ...makes, holds: next };
      return { makes: event.listed ? without(settled, id, paneId) : settled, effects };
    }

    case 'listed':
    case 'known': {
      const done = holds.filter((hold) => hold.kind === 'routed' && (event.kind === 'known' || event.panes.has(hold.paneId)));
      if (done.length === 0) return same;
      return { makes: done.reduce((left, hold) => without(left, hold.id, hold.kind === 'routed' ? hold.paneId : hold.from), makes), effects: [] };
    }
  }
}

/** The tap `id` is over. When its loading Pane was in front, the real Pane `then` is there now. */
function without({ holds, front, stay }: Makes, id: number, then: string): Makes {
  const left = holds.filter((hold) => hold.id !== id);
  if (left.length === 0) return NO_MAKES;
  return front === id ? { holds: left, front: null, stay: then } : { holds: left, front, stay };
}

/** Text typed one after another is one Key, as a Lane has it. */
function appended(keys: readonly Typed[], key: Typed): Typed[] {
  const last = keys.at(-1);
  if (last && last.kind === 'text' && key.kind === 'text' && last.gesture === key.gesture) {
    return [...keys.slice(0, -1), { ...last, bytes: [...last.bytes, ...key.bytes] }];
  }
  return [...keys, key];
}

/**
 * What each Placeholder Pane shows of the keys typed for it: the keys of each
 * open hold, oldest tap first, which is the hold they were typed into (D1).
 * Text as typed, an Enter as ⏎, any other named key in angle brackets.
 */
export function typedForNewOf(holds: readonly MakeHold[]): string[] {
  const decoder = new TextDecoder();
  return holds.flatMap((hold) => hold.kind === 'routed' ? [] : [hold.keys
    .map((typed) => {
      if (typed.kind === 'text') return decoder.decode(Uint8Array.from(typed.bytes)).replace(/\r/g, '⏎');
      if (typed.kind === 'key') {
        const name = typeof typed.key === 'string' ? typed.key : typed.key.key;
        return name === 'Enter' ? '⏎' : `<${name}>`;
      }
      return '';
    })
    .join('')]);
}
