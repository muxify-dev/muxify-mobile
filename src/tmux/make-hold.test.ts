import type { Key } from '@/outbox/key-lane';
import { NO_MAKES, stepMakes, typedForNewOf, type MakeEffect, type MakeEvent, type Makes } from './make-hold';
import type { VerbFate } from '@/outbox/verb-lane';

const text = (value: string): Key => ({ kind: 'text', bytes: [...new TextEncoder().encode(value)], gesture: false });
const typed = (key: Key, at = 1): MakeEvent => ({ kind: 'typed', key, at });
const tapped = (id: number, from = '%0'): MakeEvent => ({ kind: 'tapped', id, from, verb: 'split' });
const made = (paneId: string): VerbFate => ({ kind: 'made', paneId });
const settled = (id: number, fate: VerbFate, listed = false): MakeEvent => ({ kind: 'settled', id, fate, listed });

/** Runs the events from no hold, and answers with the holds left and every effect, in order. */
function run(...events: MakeEvent[]): Makes & { effects: MakeEffect[] } {
  let makes = NO_MAKES;
  const effects: MakeEffect[] = [];
  for (const event of events) {
    const next = stepMakes(makes, event);
    makes = next.makes;
    effects.push(...next.effects);
  }
  return { ...makes, effects };
}

/** What each effect carries, as `paneId:keys typed`. */
const sent = (effects: MakeEffect[]) =>
  effects.map((effect) => effect.kind === 'stay' ? `stay ${effect.paneId}` : `${effect.kind} ${effect.paneId}:${effect.keys.map((key) => (key.kind === 'text' ? new TextDecoder().decode(Uint8Array.from(key.bytes)) : key.kind)).join('|')}`);

describe('the keys typed while a Pane is made', () => {
  it('sends them to the new Pane, in order and with the time they were typed, when tmux made it', () => {
    const { holds, effects } = run(tapped(1), typed(text('ls'), 5), typed({ kind: 'key', key: 'Enter' }, 9), settled(1, made('%2'), true));

    expect(holds).toEqual([]);
    expect(effects).toEqual([
      {
        kind: 'send',
        paneId: '%2',
        keys: [
          { kind: 'text', bytes: [108, 115], gesture: false, typedAt: 5 },
          { kind: 'key', key: 'Enter', typedAt: 9 },
        ],
      },
    ]);
  });

  it('parks them on the Pane they were typed in when tmux refused the verb', () => {
    const { holds, effects } = run(tapped(1, '%0'), typed(text('ls')), settled(1, { kind: 'refused', error: 'no space for new pane' }));

    expect(holds).toEqual([]);
    expect(sent(effects)).toEqual(['park %0:ls']);
  });

  it('parks them when the verb was dropped, after a break or because it was never sent', () => {
    expect(sent(run(tapped(1, '%3'), typed(text('a')), settled(1, { kind: 'dropped', reason: 'the Session is gone' })).effects)).toEqual([
      'park %3:a',
    ]);
  });

  it('has nothing to send when no key was typed', () => {
    expect(run(tapped(1), settled(1, made('%2'), true)).effects).toEqual([]);
    expect(run(tapped(1), settled(1, { kind: 'refused', error: 'x' })).effects).toEqual([]);
  });

  it('keeps the keys of two quick taps apart, by the tap each came after', () => {
    const { holds, effects } = run(
      tapped(1, '%0'),
      typed(text('one')),
      tapped(2, '%2'),
      typed(text('two')),
      settled(1, made('%2'), true),
      typed(text('2b')),
      settled(2, { kind: 'refused', error: 'no space' }),
    );

    expect(holds).toEqual([]);
    expect(sent(effects)).toEqual(['send %2:one', 'park %2:two2b']);
  });

  it('keeps the first tap\'s keys if only the second is refused, and the second\'s on its own Pane', () => {
    const { effects } = run(
      tapped(1, '%0'),
      typed(text('a')),
      tapped(2, '%2'),
      typed(text('b')),
      settled(1, { kind: 'refused', error: 'x' }),
      settled(2, made('%3'), true),
    );

    expect(sent(effects)).toEqual(['park %0:a', 'send %3:b']);
  });

  it('sends a key to a Pane that is made and not listed yet, until the Topology lists it', () => {
    const early = run(tapped(1), settled(1, made('%2')), typed(text('x')));
    expect(sent(early.effects)).toEqual(['send %2:x']);
    expect(early.holds).toMatchObject([{ kind: 'routed', id: 1, paneId: '%2' }]);

    const after = run(tapped(1), settled(1, made('%2')), { kind: 'listed', panes: new Set(['%0', '%2']) });
    expect(after.holds).toEqual([]);
  });

  it('does not let a Topology that lacks the Pane release it, but a read of the Topology does', () => {
    const lacking = run(tapped(1), settled(1, made('%2')), { kind: 'listed', panes: new Set(['%0']) });
    expect(lacking.holds).toHaveLength(1);
    expect(run(tapped(1), settled(1, made('%2')), { kind: 'known' }).holds).toEqual([]);
  });

  it('does not let a read of the Topology end a tap that is still waiting for tmux', () => {
    const { holds } = run(tapped(1), typed(text('a')), { kind: 'known' }, { kind: 'listed', panes: new Set(['%2']) });
    expect(holds).toMatchObject([{ kind: 'open', id: 1 }]);
  });

  it('ignores the end of a tap it does not know', () => {
    expect(run(settled(9, made('%2'))).effects).toEqual([]);
  });

  it('merges text typed one key after another into one Key, as a Lane does', () => {
    const { effects } = run(tapped(1), typed(text('l')), typed(text('s')), settled(1, made('%2'), true));
    expect(sent(effects)).toEqual(['send %2:ls']);
  });
});

describe('what each Placeholder shows of the keys typed for it', () => {
  it('gives each open tap its own keys, oldest first, and none for a tap that ended', () => {
    const typing = run(tapped(1), typed(text('l')), tapped(2), typed(text('ls')), typed({ kind: 'key', key: 'Enter' }), typed({ kind: 'key', key: 'Escape' }));
    expect(typedForNewOf(typing.holds)).toEqual(['l', 'ls⏎<Escape>']);
    expect(typedForNewOf(NO_MAKES.holds)).toEqual([]);
    expect(typedForNewOf(run(tapped(1), typed(text('ls')), settled(1, made('%2'))).holds)).toEqual([]);
  });
});

describe('going back while the new Pane loads', () => {
  const back: MakeEvent = { kind: 'swiped', to: 'back', active: '%0' };
  const ahead = (active = '%0'): MakeEvent => ({ kind: 'swiped', to: 'ahead', active });
  const listed = (...panes: string[]): MakeEvent => ({ kind: 'listed', panes: new Set(panes) });

  it('stays on the old Pane when tmux makes the new one, and sends that one only its own keys', () => {
    const away = run(tapped(1), typed(text('new')), back, typed(text('old')));
    expect(away).toMatchObject({ front: null, stay: '%0' });

    const after = run(tapped(1), typed(text('new')), back, typed(text('old')), settled(1, made('%2')));
    expect(sent(after.effects)).toEqual(['send %2:new', 'stay %0']);
    expect(after).toMatchObject({ front: null, stay: '%0' });
    expect(run(tapped(1), back, settled(1, made('%2')), listed('%0', '%2'))).toMatchObject(NO_MAKES);
  });

  it('takes keys again after a swipe ahead, and arrives as if it never left', () => {
    const { effects, front } = run(tapped(1), typed(text('a')), back, ahead(), typed(text('b')));
    expect([effects, front]).toEqual([[], 1]);
    expect(sent(run(tapped(1), typed(text('a')), back, ahead(), typed(text('b')), settled(1, made('%2'), true)).effects)).toEqual(['send %2:ab']);
  });

  it('goes back also in the moment between the Pane being made and being listed', () => {
    const { effects, front, stay } = run(tapped(1), settled(1, made('%2')), back);
    expect([sent(effects), front, stay]).toEqual([['stay %0'], null, '%0']);
  });

  it('goes through the loading Panes of several taps one at a time, and no further', () => {
    const taps = [tapped(1), tapped(2), tapped(3)];
    const fronts = (...events: MakeEvent[]) => run(...taps, ...events).front;
    expect([fronts(), fronts(back), fronts(back, back), fronts(back, back, back)]).toEqual([3, 2, 1, null]);
    expect([fronts(ahead()), fronts(back, back, back, ahead()), fronts(back, back, ahead())]).toEqual([3, 1, 2]);
  });

  it('keeps the first new Pane in front when the second tap ends after it', () => {
    const { effects, stay } = run(tapped(1), tapped(2), back, settled(1, made('%2'), true), settled(2, made('%3')));
    expect(sent(effects)).toEqual(['stay %2']);
    expect(stay).toBe('%2');
  });

  it('counts the second loading Pane beside the first new Pane, which it splits', () => {
    const makes = run(tapped(1), tapped(2), back, settled(1, made('%2'), true));
    expect(makes.holds).toMatchObject([{ id: 2, from: '%2' }]);
    expect(stepMakes(makes, ahead('%2')).makes.front).toBe(2);
    expect(stepMakes(makes, ahead('%0')).makes.front).toBeNull();
  });

  it('goes back to the Pane it split, when tmux moved to the Pane of an earlier tap meanwhile', () => {
    const { effects, stay } = run(tapped(1), back, tapped(2), settled(1, made('%2'), true), { ...back, active: '%2' });
    expect([sent(effects), stay]).toEqual([['stay %0'], '%0']);
  });

  it('says nothing about the active Pane when a loading Pane in front waits behind the made one', () => {
    expect(run(tapped(1), tapped(2), settled(1, made('%2'), true))).toMatchObject({ effects: [], front: 2, stay: null });
  });

  it('stays on another Pane that the user picked', () => {
    const { effects, stay } = run(tapped(1), { kind: 'picked', paneId: '%1' }, settled(1, made('%2')));
    expect([sent(effects), stay]).toEqual([['stay %1'], '%1']);
  });

  it('shows the old Pane of a refused split that was in front, while another tap waits', () => {
    expect(run(tapped(1), tapped(2), back, settled(1, { kind: 'refused', error: 'x' }))).toMatchObject({ front: null, stay: '%0', holds: [{ id: 2, from: '%0' }] });
  });

  it('has no way back from a New Window', () => {
    const tap: MakeEvent = { kind: 'tapped', id: 1, from: '%0', verb: 'new-window' };
    expect(run(tap, back).front).toBe(1);
    expect(run(tap, { kind: 'picked', paneId: '%1' }).front).toBe(1);
  });

  it('comes to the front when the user presses it', () => {
    expect(run(tapped(1), back, { kind: 'pressed', id: 1 })).toMatchObject({ front: 1, stay: null });
  });
});
