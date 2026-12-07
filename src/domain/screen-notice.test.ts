import { createTestClock } from '@/lib/test-clock';

import { coverOf, type Cover } from './cover';
import type { Typing } from './typing';
import { IDLE, reached, send, type HostWrite } from './host-write';
import {
  coverNotice, heldKeysNotice, hostProblemNotice, hostReadNotice, hostScreenNotice, hostWriteNotice, nextChange, noticeWords, noticesOf, pickNotice, TRYING_AGAIN,
  type NoticeAction, type ScreenNotice,
} from './screen-notice';

const noop = () => {};
const action = (id: string): NoticeAction => ({ id, label: id, onPress: noop });
const wait = (key: string, since: number, showsSeconds = false): ScreenNotice => ({ kind: 'wait', key, title: `${key}…`, since, showsSeconds });
const blocker = (key: string): ScreenNotice => ({ kind: 'blocker', key, title: key, actions: [action('fix')] });
const event = (key: string, at: number): ScreenNotice => ({ kind: 'event', key, title: key, at, close: { by: 'x', onClose: noop, actions: [] } });
const note = (key: string, at: number): ScreenNotice => ({ kind: 'note', key, title: key, at, onGone: noop });

const keyOf = (picked: ScreenNotice | null) => picked?.key ?? null;

describe('the Banner that a screen shows', () => {
  const clock = createTestClock(10_000);
  const now = () => clock.now();

  it.each([
    ['a Blocker before an Event, a Wait and a Note', [note('n', 9_900), wait('w', 0), event('e', 9_000), blocker('b')], 'b'],
    ['an Event before a Wait and a Note', [note('n', 9_900), wait('w', 0), event('e', 9_000)], 'e'],
    ['a Wait before a Note', [note('n', 9_900), wait('w', 0)], 'w'],
    ['the newest Event of two', [event('old', 1_000), event('new', 2_000)], 'new'],
    ['the newest Wait of two', [wait('old', 1_000), wait('new', 2_000)], 'new'],
    ['the later Blocker of two', [blocker('first'), blocker('second')], 'second'],
    ['nothing when a screen has nothing', [], null],
  ] as const)('shows %s', (_name, candidates, expected) => {
    expect(keyOf(pickNotice(candidates, now()))).toBe(expected);
  });

  it('shows a Wait 0.5 s after it starts, and a Note for 4 s', () => {
    const candidates = [wait('w', clock.now()), note('n', clock.now() - 3_900)];
    expect(keyOf(pickNotice(candidates, now()))).toBe('n');
    clock.advance(100);
    expect(keyOf(pickNotice(candidates, now()))).toBeNull();
    clock.advance(400);
    expect(keyOf(pickNotice(candidates, now()))).toBe('w');
  });

  it('shows a Wait at once when a Banner is on screen already', () => {
    const candidates = [wait('w', now())];
    expect(pickNotice(candidates, now())).toBeNull();
    expect(keyOf(pickNotice(candidates, now(), true))).toBe('w');
  });

  it('shows a Wait under a Blocker only after the Blocker goes', () => {
    const candidates = [wait('w', 0), blocker('b')];
    expect(keyOf(pickNotice(candidates, now()))).toBe('b');
    expect(keyOf(pickNotice([candidates[0]], now()))).toBe('w');
  });
});

describe('the next change of the pick', () => {
  it.each([
    ['a Wait that starts now: at 0.5 s', [wait('w', 1_000)], 1_000, 1_500],
    ['a Wait that shows: nothing', [wait('w', 0)], 1_000, null],
    ['a Wait that shows seconds: at 5 s', [wait('w', 0, true)], 1_000, 5_000],
    ['a Wait that shows seconds: each second after 5 s', [wait('w', 0, true)], 7_200, 8_000],
    ['a Note: at 4 s', [note('n', 1_000)], 2_000, 5_000],
    ['a Note that has gone: nothing', [note('n', 1_000)], 5_000, null],
    ['the soonest of several', [note('n', 1_000), wait('w', 2_000)], 2_100, 2_500],
    ['a Blocker or an Event: nothing', [blocker('b'), event('e', 0)], 100, null],
  ] as const)('is %s', (_name, candidates, now, expected) => {
    expect(nextChange(candidates, now)).toBe(expected);
  });

  it('does not wait 0.5 s when a Banner is on screen', () => {
    expect(nextChange([wait('w', 1_000)], 1_000, true)).toBeNull();
  });
});

describe('the words of a Banner', () => {
  it('counts the seconds of a Wait that shows them, after 5 s', () => {
    const w = wait('Creating X', 0, true);
    expect(noticeWords(w, 4_900).title).toBe('Creating X…');
    expect(noticeWords(w, 7_100).title).toBe('Creating X… 7 s');
  });

  it('says Trying again with the reason under it while a Blocker runs its fix', () => {
    const b: ScreenNotice = { kind: 'blocker', key: 'b', title: 'Could not reach Dev', reason: 'Timed out', retrying: true, actions: [action('try-again')] };
    expect(noticeWords(b, 0)).toEqual({ title: TRYING_AGAIN, body: 'Could not reach Dev. Timed out' });
    expect(noticeWords({ ...b, retrying: false }, 0)).toEqual({ title: 'Could not reach Dev', body: 'Timed out' });
  });
});

describe('the notice of each source', () => {
  const read = (patch: Partial<Parameters<typeof hostReadNotice>[0]['read']>) => ({ pendingSince: null, error: null, retry: noop, ...patch });

  it('turns a running Host Read into a Wait that starts when the read did', () => {
    expect(hostReadNotice({ key: 'r', read: read({ pendingSince: 7 }), doing: 'Reading Go to' }))
      .toMatchObject({ kind: 'wait', title: 'Reading Go to…', since: 7 });
    expect(hostReadNotice({ key: 'r', read: read({}), doing: 'x' })).toBeNull();
  });

  it('turns a failed Host Read into a Blocker with Try again, retrying while it runs', () => {
    const error = { reason: 'Timed out', hostProblem: false };
    expect(hostReadNotice({ key: 'r', read: read({ error }), doing: 'x' }))
      .toMatchObject({ kind: 'blocker', title: 'Timed out', retrying: false, actions: [{ label: 'Try again' }] });
    expect(hostReadNotice({ key: 'r', read: read({ error, pendingSince: 3 }), doing: 'x' }))
      .toMatchObject({ kind: 'blocker', retrying: true });
  });

  it('says nothing for a read that met the Host Problem on a screen that shows it', () => {
    const error = { reason: 'Dev did not answer', hostProblem: true };
    expect(hostReadNotice({ key: 'r', read: read({ error }), doing: 'x', hostProblemShown: true })).toBeNull();
    expect(hostReadNotice({ key: 'r', read: read({ error }), doing: 'x' })).toMatchObject({ kind: 'blocker' });
  });

  describe('a Host Write', () => {
    const words = { host: 'Dev', sending: 'Creating Fix', mayHaveHappened: 'It may exist.' };
    const of = (write: HostWrite) => hostWriteNotice({ key: 'w', write, words, onRetry: noop, onCheck: noop, onClose: noop });

    it('is a Wait that counts seconds while it runs', () => {
      expect(of(reached(send(IDLE, 40)!, 'sending'))).toMatchObject({ kind: 'wait', title: 'Creating Fix on Dev…', since: 40, showsSeconds: true });
      expect(of(IDLE)).toBeNull();
    });

    it('is an Event with Retry and ✕ when it failed', () => {
      const failed = of({ kind: 'failed', reason: 'Refused' });
      expect(failed).toMatchObject({ kind: 'event', title: 'Refused', close: { by: 'x', actions: [{ label: 'Retry' }] } });
    });

    it('says nothing when the reasons belong to fields', () => {
      expect(of({ kind: 'failed', reason: 'no', fields: { title: 'taken' } })).toBeNull();
    });

    it('is a Blocker with Check when unsure', () => {
      expect(of({ kind: 'unsure', reason: 'No answer.' })).toMatchObject({ kind: 'blocker', title: 'No answer. It may exist.', actions: [{ label: 'Check' }] });
    });
  });

  it('turns the Host Problem into a Blocker with Try again', () => {
    expect(hostProblemNotice({ key: 'p', title: 'Could not reach Dev', reason: null, retrying: true, onRetry: noop }))
      .toMatchObject({ kind: 'blocker', title: 'Could not reach Dev', retrying: true });
  });

  it('drops the sources with nothing to say', () => {
    expect(noticesOf(null, false, wait('w', 0))).toHaveLength(1);
  });
});

describe('the Cover', () => {
  const place = { hostName: 'dev-box', session: 'api' };
  const painted = (typing: Typing): Cover =>
    coverOf({ missing: null, lookup: null, attach: { typing, step: 'attaching', paintedOnce: true }, place });
  const notice = (cover: Cover) => coverNotice({ key: 'cover', cover, since: 9, onAction: noop });

  it('is a Wait while painted content waits, from the start of the wait', () => {
    expect(notice(painted({ kind: 'waiting', for: 'reconnecting' }))).toEqual({ kind: 'wait', key: 'cover', title: 'Reconnecting', since: 9 });
  });

  it('is a Blocker with the actions of its Stop when painted content stopped', () => {
    const blocked = notice(painted({ kind: 'stopped', reason: { kind: 'host-unreachable', detail: 'Timed out' } }));
    expect(blocked).toMatchObject({ kind: 'blocker', title: 'Could not reach dev-box', reason: 'Timed out' });
    expect((blocked as Extract<ScreenNotice, { kind: 'blocker' }>).actions.map((a) => a.label)).toEqual(['Try again', 'Edit Host', 'Go to Host']);
  });

  it('says nothing for a Session switch or the Connection Screen', () => {
    expect(notice(painted({ kind: 'waiting', for: 'switching' }))).toBeNull();
    expect(notice(coverOf({ missing: 'no Host', lookup: null, attach: null, place }))).toBeNull();
  });
});

describe('typed keys that did not reach their Pane', () => {
  const of = (kind: 'held' | 'discarded', compose: string) =>
    heldKeysNotice({ key: 'k', kind, words: { preview: 'ls\n', reason: 'Not sent', compose }, onDiscard: noop, onCompose: noop, onSend: noop, sendDisabled: true, onClose: noop });

  it('is an Event that Discard, Move to Composer or Send closes, with no ✕', () => {
    const held = of('held', 'Move to Composer') as Extract<ScreenNotice, { kind: 'event' }>;
    expect(held.close.by).toBe('action');
    expect(held.close.actions.map((a) => a.label)).toEqual(['Discard', 'Move to Composer', 'Send']);
    expect(held.close.actions[2]).toMatchObject({ disabled: true });
    expect((of('held', '') as Extract<ScreenNotice, { kind: 'event' }>).close.actions.map((a) => a.label)).toEqual(['Discard', 'Send']);
  });

  it('is an Event with ✕, and Move to Composer when the keys can go there, once they are discarded', () => {
    const gone = of('discarded', 'Move to Composer') as Extract<ScreenNotice, { kind: 'event' }>;
    expect(gone.close.by).toBe('x');
    expect(gone.close.actions.map((a) => a.label)).toEqual(['Move to Composer']);
    expect((of('discarded', '') as Extract<ScreenNotice, { kind: 'event' }>).close.actions).toEqual([]);
  });
});

describe('the Host Screen', () => {
  const of = (notice: Parameters<typeof hostScreenNotice>[0]) => hostScreenNotice(notice, { since: 5, retrying: true, onRetry: noop });

  it('waits as a Wait from the start of the screen\'s wait', () => {
    expect(of({ kind: 'wait', text: 'Reading Dev…' })).toMatchObject({ kind: 'wait', title: 'Reading Dev…', since: 5 });
  });

  it('turns the refusal and the Host Problem into Blockers with Try again', () => {
    expect(of({ kind: 'refused', message: 'no server' })).toMatchObject({ kind: 'blocker', title: 'no server', retrying: true, actions: [{ label: 'Try again' }] });
    expect(of({ kind: 'host-problem', title: 'Could not reach Dev', detail: 'Timed out' }))
      .toMatchObject({ kind: 'blocker', title: 'Could not reach Dev', reason: 'Timed out' });
  });
});

describe('the shapes that the type rejects', () => {
  it('has no Blocker without a fix, no Note with an action and no Event without a close', () => {
    // @ts-expect-error A Blocker has no close and needs a fix (D12).
    const noFix: ScreenNotice = { kind: 'blocker', key: 'b', title: 'b', actions: [] };
    // @ts-expect-error A Note has no actions (D11).
    const withAction: ScreenNotice = { kind: 'note', key: 'n', title: 'n', at: 0, onGone: noop, actions: [action('x')] };
    // @ts-expect-error An Event always has a way to close.
    const noClose: ScreenNotice = { kind: 'event', key: 'e', title: 'e', at: 0 };
    expect([noFix, withAction, noClose]).toHaveLength(3);
  });
});
