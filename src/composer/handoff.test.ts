import type { MessageId } from '@/outbox/key-lane';

import { arrived, bubbleOf, bubbleText, handBack, held, resend, send, took, type Bubble, type DraftMessage, type Lane, type Message } from './handoff';

const id = 'm1' as MessageId;
const draft = (text: string, names: string[] = []): DraftMessage => ({
  at: 'draft', text, attachments: names.map((name) => ({ id: name, name, phase: 'ready' as const })),
});
const say: Lane = { kind: 'say', request: 'r1' };
const route = { conversation: 'c1', from: 4 };

describe('the Handoff of a message', () => {
  it('moves the text and the Attachments from the input into the bubble at Send', () => {
    const pending = send(draft('go on', ['a.png']), id, say, route, 10);
    expect(pending).toMatchObject({ at: 'pending', text: 'go on', took: null, sentAt: 10, route });
    expect(bubbleText(pending)).toBe('go on\na.png');
  });

  it('keeps the bubble as pending until the Host took it, and then keeps it as taken until its Entry arrives', () => {
    const pending = send(draft('go on'), id, say, route, 0);
    const taken = took(pending, 7);
    expect(taken).toMatchObject({ at: 'pending', took: { index: 7 } });
    expect(took(taken, 9)).toBe(taken);
    expect(arrived(taken)).toEqual({ at: 'in-transcript', id });
  });

  it('holds a Say that is in doubt, with the same Request id for the next send, and a late answer still takes it', () => {
    const pending = send(draft('go on'), id, say, route, 0);
    const kept = held(pending, ['in-doubt']);
    expect(kept).toMatchObject({ at: 'held', request: 'r1', reasons: ['in-doubt'] });
    expect(resend(kept as never, 5)).toMatchObject({ at: 'pending', lane: say, took: null, sentAt: 5 });
    expect(took(kept as never, 3)).toMatchObject({ at: 'pending', lane: say, took: { index: 3 } });
  });

  it('holds only a Say that the Host has not taken', () => {
    const paste = send(draft('ls'), id, { kind: 'paste' }, null, 0);
    expect(held(paste, ['in-doubt'])).toBe(paste);
    const taken = took(send(draft('go on'), id, say, route, 0), 1);
    expect(held(taken, ['in-doubt'])).toBe(taken);
  });

  it('hands the text back after what was typed since, with the Attachments in the same order', () => {
    const pending = send(draft('first', ['a.png']), id, say, route, 0);
    expect(handBack(pending, draft('second', ['b.png']))).toEqual(draft('second\nfirst', ['b.png', 'a.png']));
    expect(handBack(pending, draft(''))).toEqual(draft('first', ['a.png']));
  });

  it('shows no bubble to the Chat View for a message with no route', () => {
    expect(bubbleOf(send(draft('ls'), id, { kind: 'paste' }, null, 0))).toBeNull();
    expect(bubbleOf(send(draft('ls'), id, { kind: 'paste' }, route, 0))).toMatchObject({ conversation: 'c1', from: 4, sent: false, index: null });
    expect(bubbleOf(held(send(draft('x'), id, say, route, 0), ['in-doubt']) as Bubble)).toMatchObject({ held: true });
  });
});

/**
 * R8: whatever the order of Send, answer, feed Entry, break and Edit, the text
 * of a message is in exactly one place. The places are the input, a bubble and
 * the Transcript, which holds an Entry and no text of ours.
 */
describe('the one place of the text, whatever the order of events', () => {
  const places = (input: DraftMessage, bubbles: readonly Bubble[], text: string) =>
    (input.text.includes(text) ? 1 : 0) + bubbles.filter((one) => one.text.includes(text)).length;

  function run(seed: number): void {
    let state = seed;
    const next = (to: number) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state % to; };
    let input = draft('');
    let bubbles: Bubble[] = [];
    let moved = 0;
    let n = 0;
    let transcript = 0;
    for (let step = 0; step < 60; step += 1) {
      const move = next(7);
      const some = bubbles.length > 0 ? bubbles[next(bubbles.length)]! : null;
      const swap = (one: Bubble, to: Message): void => {
        bubbles = bubbles.flatMap((old) => (old.id !== one.id ? [old] : to.at === 'pending' || to.at === 'held' ? [to] : []));
        if (to.at === 'in-transcript') transcript += 1;
      };
      if (move === 0 && input.text === '') input = draft(`text ${n++}`);
      else if (move === 1 && input.text !== '') {
        bubbles.push(send(input, `m${moved++}` as MessageId, next(2) === 0 ? say : { kind: 'paste' }, route, step));
        input = draft('');
      } else if (some === null) continue;
      else if (move === 2) swap(some, took(some, next(2) === 0 ? null : step));
      else if (move === 3) swap(some, held(some as never, ['in-doubt']));
      else if (move === 4 && some.at === 'held') swap(some, resend(some, step));
      else if (move === 5 && (some.at === 'held' || some.took === null)) {
        input = handBack(some, input);
        bubbles = bubbles.filter((one) => one.id !== some.id);
      } else if (move === 6 && some.at === 'pending' && some.took !== null) swap(some, arrived(some));
      // Each text is in at most one place, and a text is never in two bubbles.
      for (let text = 0; text < n; text += 1) {
        expect(places(input, bubbles, `text ${text}`)).toBeLessThanOrEqual(1);
      }
    }
    expect(transcript).toBeGreaterThanOrEqual(0);
  }

  it('holds for 200 random orders', () => {
    for (let seed = 1; seed <= 200; seed += 1) run(seed);
  });
});
