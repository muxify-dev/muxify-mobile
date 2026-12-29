import { nextChange, noticesOf, pickNotice, type ScreenNotice } from './screen-notice';

const noop = () => {};
const event = (at: number): ScreenNotice => ({ kind: 'event', key: 'e', title: 'Failed', at, close: { by: 'x', onClose: noop, actions: [] } });
const note = (at: number): ScreenNotice => ({ kind: 'note', key: 'n', title: 'Copied', at, onGone: noop });

it('keeps an Event above a newer Note until the Event closes', () => {
  const first = event(0), last = event(1), fact = note(2);
  expect(pickNotice([first, last, fact], 3)).toBe(last);
  expect(pickNotice([fact, first, last], 3)).toBe(last);
  expect(pickNotice([fact], 3)).toBe(fact);
  expect(pickNotice([], 3)).toBeNull();
});

it('takes the last result on a tie', () => {
  const a = note(10), b = note(10);
  expect(pickNotice(noticesOf(a, null, false, b), 12)).toBe(b);
});

it('expires a Note after four seconds even when another result is visible', () => {
  const facts = [note(10), note(20)];
  expect(nextChange([...facts, event(21)], 21)).toBe(4010);
  expect(nextChange(facts, 4010)).toBe(4020);
  expect(pickNotice(facts, 4019)).toBe(facts[1]);
  expect(pickNotice(facts, 4020)).toBeNull();
  expect(nextChange(facts, 4020)).toBeNull();
});

it('requires a way to close every Event and permits no action on a Note', () => {
  // @ts-expect-error A Note has no actions.
  const withAction: ScreenNotice = { kind: 'note', key: 'n', title: 'n', at: 0, onGone: noop, actions: [] };
  // @ts-expect-error Every Event has a way to close.
  const noClose: ScreenNotice = { kind: 'event', key: 'e', title: 'e', at: 0 };
  expect([withAction, noClose]).toHaveLength(2);
});
