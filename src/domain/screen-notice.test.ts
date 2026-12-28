import { createTestClock } from '@/lib/test-clock';

import { IDLE, reached, send, type HostWrite } from './host-write';
import {
  hostProblemNotice, hostReadNotice, hostWriteNotice, nextChange, noticeWords, noticesOf, pickNotice, styleOf, TRYING_AGAIN,
  type NoticeAction, type NoticeTiming, type ScreenNotice,
} from './screen-notice';

type Blocker = Extract<ScreenNotice, { kind: 'blocker' }>;
type Event = Extract<ScreenNotice, { kind: 'event' }>;

function eventOf(notice: ScreenNotice | null): Event {
  if (notice?.kind !== 'event') throw new Error(`expected an Event, got ${notice?.kind ?? 'nothing'}`);
  return notice;
}

const noop = () => {};
const action = (id: string): NoticeAction => ({ id, label: id, onPress: noop });
const wait = (key: string, elapsedFrom?: number): ScreenNotice => ({ kind: 'wait', key, title: `${key}…`, ...(elapsedFrom === undefined ? {} : { elapsedFrom }) });
const blocker = (key: string): ScreenNotice => ({ kind: 'blocker', key, title: key, actions: [action('fix')] });
const event = (key: string, at: number): ScreenNotice => ({ kind: 'event', key, title: key, at, close: { by: 'x', onClose: noop, actions: [] } });
const note = (key: string, at: number): ScreenNotice => ({ kind: 'note', key, title: key, at, onGone: noop });
/** What the layer knows: each Wait began at its start, and whether a Banner shows. */
const timing = (starts: Record<string, number> = {}, bannerShown = false): NoticeTiming => ({ bannerShown, starts: new Map(Object.entries(starts)) });

const keyOf = (picked: ScreenNotice | null) => picked?.key ?? null;

describe('the Banner that a screen shows', () => {
  const clock = createTestClock(10_000);
  const now = () => clock.now();

  it.each([
    ['a Blocker before an Event, a Wait and a Note', [note('n', 9_900), wait('w'), event('e', 9_000), blocker('b')], 'b'],
    ['an Event before a Wait and a Note', [note('n', 9_900), wait('w'), event('e', 9_000)], 'e'],
    ['a Wait before a Note', [note('n', 9_900), wait('w')], 'w'],
    ['the newest Event of two', [event('old', 1_000), event('new', 2_000)], 'new'],
    ['the newest Wait of two', [wait('old'), wait('new')], 'new'],
    ['the later Blocker of two', [blocker('first'), blocker('second')], 'second'],
    ['nothing when a screen has nothing', [], null],
  ] as const)('shows %s', (_name, candidates, expected) => {
    expect(keyOf(pickNotice(candidates, now(), timing({ old: 1_000, new: 2_000, w: 0 })))).toBe(expected);
  });

  it('shows a Wait 0.5 s after it starts, and a Note for 4 s', () => {
    const candidates = [wait('w'), note('n', clock.now() - 3_900)];
    const started = timing({ w: clock.now() });
    expect(keyOf(pickNotice(candidates, now(), started))).toBe('n');
    clock.advance(100);
    expect(keyOf(pickNotice(candidates, now(), started))).toBeNull();
    clock.advance(400);
    expect(keyOf(pickNotice(candidates, now(), started))).toBe('w');
  });

  it('shows a Wait at once when a Banner is on screen already', () => {
    const candidates = [wait('w')];
    expect(pickNotice(candidates, now(), timing({ w: now() }))).toBeNull();
    expect(keyOf(pickNotice(candidates, now(), timing({ w: now() }, true)))).toBe('w');
  });

  it('shows a Wait under a Blocker only after the Blocker goes', () => {
    const candidates = [wait('w'), blocker('b')];
    expect(keyOf(pickNotice(candidates, now(), timing({ w: 0 })))).toBe('b');
    expect(keyOf(pickNotice([candidates[0]], now(), timing({ w: 0 })))).toBe('w');
  });
});

describe('the next change of the pick', () => {
  it.each([
    ['a Wait that starts now: at 0.5 s', [wait('w')], 1_000, { w: 1_000 }, 1_500],
    ['a Wait that shows: its first note', [wait('w')], 1_000, { w: 0 }, 8_000],
    ['a Wait with its last note: nothing', [wait('w')], 60_000, { w: 0 }, null],
    ['a Wait for work that takes long: nothing', [{ ...wait('w'), takesLong: true }], 1_000, { w: 0 }, null],
    ['a Wait that began before it showed: its note, from then', [{ ...wait('w'), since: 0 }], 10_000, { w: 9_000 }, 18_000],
    ['a Wait that counts seconds: at 5 s', [wait('w', 0)], 1_000, { w: 0 }, 5_000],
    ['a Wait that counts seconds: each second after 5 s', [wait('w', 0)], 7_200, { w: 0 }, 8_000],
    ['a Note: at 4 s', [note('n', 1_000)], 2_000, {}, 5_000],
    ['a Note that has gone: nothing', [note('n', 1_000)], 5_000, {}, null],
    ['the soonest of several', [note('n', 1_000), wait('w')], 2_100, { w: 2_000 }, 2_500],
    ['a Blocker or an Event: nothing', [blocker('b'), event('e', 0)], 100, {}, null],
  ] as const)('is %s', (_name, candidates, now, starts, expected) => {
    expect(nextChange(candidates, now, timing(starts))).toBe(expected);
  });

  it('does not wait 0.5 s when a Banner is on screen', () => {
    expect(nextChange([wait('w')], 1_000, timing({ w: 1_000 }, true))).toBe(9_000);
  });
});

describe('the words of a Banner', () => {
  it('counts the seconds of a Wait that carries them, after 5 s', () => {
    const w = wait('Creating X', 0);
    expect(noticeWords(w, 4_900).title).toBe('Creating X…');
    expect(noticeWords(w, 7_100).title).toBe('Creating X… 7 s');
  });

  it('says under a Wait that it takes too long, from when the wait began', () => {
    const at = (notice: ScreenNotice, now: number) => noticeWords(notice, now, timing({ w: 1_000 })).body;
    expect(at(wait('w'), 8_900)).toBeUndefined();
    expect(at(wait('w'), 9_000)).toBe('This is taking longer than usual.');
    expect(at({ ...wait('w'), since: 0 } as ScreenNotice, 8_000)).toBe('This is taking longer than usual.');
    expect(at(wait('w', 500), 8_500)).toBe('This is taking longer than usual.');
    expect(at({ ...wait('w'), takesLong: true } as ScreenNotice, 90_000)).toBeUndefined();
  });

  it('says Trying again with the reason under it while a Blocker runs its fix', () => {
    const b: Blocker = { kind: 'blocker', key: 'b', title: 'Could not reach Dev', reason: 'Timed out', retrying: true, actions: [action('try-again')] };
    expect(noticeWords(b, 0)).toEqual({ title: TRYING_AGAIN, body: 'Could not reach Dev. Timed out' });
    expect(noticeWords({ ...b, retrying: false }, 0)).toEqual({ title: 'Could not reach Dev', body: 'Timed out' });
  });

  it('draws a Wait with a spinner, a Blocker and an Event as a warning, and a Note as news', () => {
    expect(styleOf(wait('w'))).toEqual({ leading: 'spinner', tone: 'neutral' });
    expect(styleOf(blocker('b')).tone).toBe('warning');
    expect(styleOf(event('e', 0)).tone).toBe('warning');
    expect(styleOf({ ...eventOf(event('e', 0)), done: true })).toEqual({ leading: 'info', tone: 'neutral' });
    expect(styleOf(note('n', 0))).toEqual({ leading: 'info', tone: 'neutral' });
  });
});

describe('the notice of each source', () => {
  const read = (patch: Partial<Parameters<typeof hostReadNotice>[0]['read']> = {}) => ({ isPending: false, error: null, retry: noop, ...patch });
  const error = { reason: 'Timed out', hostProblem: false };

  it('turns a running Host Read into a Wait', () => {
    expect(hostReadNotice({ key: 'r', read: read({ isPending: true }), doing: 'Reading Go to', failure: 'blocker' }))
      .toEqual({ kind: 'wait', key: 'r', title: 'Reading Go to…' });
    expect(hostReadNotice({ key: 'r', read: read(), doing: 'x', failure: 'blocker' })).toBeNull();
  });

  it('turns a failed Host Read into a Blocker with Try again where the content needs it, retrying while it runs', () => {
    expect(hostReadNotice({ key: 'r', read: read({ error }), doing: 'x', failure: 'blocker' }))
      .toMatchObject({ kind: 'blocker', title: 'Timed out', retrying: false, actions: [{ label: 'Try again' }] });
    expect(hostReadNotice({ key: 'r', read: read({ error, isPending: true }), doing: 'x', failure: 'blocker' }))
      .toMatchObject({ kind: 'blocker', retrying: true });
  });

  it('turns a failed Host Read into an Event with Try again and ✕ where the content works without it', () => {
    const failed = hostReadNotice({ key: 'r', read: read({ error }), doing: 'x', failure: 'event', at: 40, onClose: noop });
    expect(failed).toMatchObject({ kind: 'event', title: 'Timed out', at: 40, close: { by: 'x', actions: [{ label: 'Try again' }] } });
    const retrying = eventOf(hostReadNotice({ key: 'r', read: read({ error, isPending: true }), doing: 'x', failure: 'event', at: 40, onClose: noop }));
    expect(retrying.close.actions[0]).toMatchObject({ disabled: true });
  });

  it('says nothing for a read that met the Host Problem on a screen that shows it', () => {
    const problem = { reason: 'Dev did not answer', hostProblem: true };
    expect(hostReadNotice({ key: 'r', read: read({ error: problem }), doing: 'x', failure: 'blocker', hostProblemShown: true })).toBeNull();
    expect(hostReadNotice({ key: 'r', read: read({ error: problem }), doing: 'x', failure: 'blocker' })).toMatchObject({ kind: 'blocker' });
  });

  describe('a Host Write', () => {
    const handle = (write: HostWrite) => ({ write, hostName: 'Dev', dismiss: noop });
    const of = (write: HostWrite) => hostWriteNotice('w', handle(write), { sending: 'Creating Fix', mayHaveHappened: 'It may exist.', onRetry: noop, onCheck: noop });

    it('is a Wait that counts seconds from its start while it runs', () => {
      expect(of(reached(send(IDLE, 40)!, 'sending'))).toEqual({ kind: 'wait', key: 'w', title: 'Creating Fix on Dev…', elapsedFrom: 40 });
      expect(of(IDLE)).toBeNull();
    });

    it('is an Event with Retry and ✕ when it failed, from the time it ended', () => {
      expect(of({ kind: 'failed', reason: 'Refused', endedAt: 77 }))
        .toMatchObject({ kind: 'event', title: 'Refused', at: 77, close: { by: 'x', actions: [{ label: 'Retry' }] } });
    });

    it('says nothing when the reasons belong to fields', () => {
      expect(of({ kind: 'failed', reason: 'no', endedAt: 1, fields: { title: 'taken' } })).toBeNull();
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
    expect(noticesOf(null, false, wait('w'))).toHaveLength(1);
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
