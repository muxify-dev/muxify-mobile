import type { InputNotice } from '@/outbox/key-lane';

import type { ScreenNotice } from '@/domain/screen-notice';

import { heldKeysNotice, inputNoticeCopy, shownInputNotice } from './input-notice-copy';

const held = (paneId: string, over: Partial<Extract<InputNotice, { kind: 'held' }>> = {}): Extract<InputNotice, { kind: 'held' }> => ({
  kind: 'held',
  paneId,
  preview: 'ls -la⏎',
  at: 0,
  reasons: ['risky-keys'],
  message: true,
  ...over,
});

describe('which notice the screen shows', () => {
  const waiting: InputNotice = { kind: 'waiting', paneId: '%1' };
  const discarded: InputNotice = { kind: 'discarded', paneId: '%2', preview: 'b', at: 0, reason: 'pane-gone', message: true };

  it('the active Pane’s, when it has one', () => {
    expect(shownInputNotice([discarded, held('%3')], '%3')).toEqual(held('%3'));
  });

  it('else the first, also for a Pane that is not on screen', () => {
    expect(shownInputNotice([waiting, discarded, held('%3')], '%1')).toEqual(discarded);
  });

  it('none for keys that only wait for the Connection', () => {
    expect(shownInputNotice([waiting], '%1')).toBeNull();
  });
});

describe('what a notice says', () => {
  it('shows only counts and a paste reminder, with no way to send them', () => {
    const loss = { kind: 'lost', paneId: '%1', count: 8, paste: false, at: 1 } as const;
    expect(inputNoticeCopy(loss, '%1')).toEqual({ preview: '8 keys were not sent. Type them again.', reason: '', compose: null });
    expect(inputNoticeCopy({ ...loss, count: 1 }, '%2')).toEqual({
      preview: '1 key was not sent. Type it again.', reason: 'Typed in another Pane.', compose: null,
    });
    expect(inputNoticeCopy({ ...loss, count: 0, paste: true }, '%1')).toEqual({
      preview: 'A paste was not sent. Paste it again.', reason: '', compose: null,
    });
  });

  it('calls a Composer Send a message, and offers its Draft to the active Pane after a discard for another Pane', () => {
    const notice = { kind: 'discarded', paneId: '%2', preview: 'make⏎', at: 0, reason: 'pane-gone', message: true } as const;
    expect(inputNoticeCopy(notice, '%1')).toMatchObject({
      reason: 'For another Pane. Message not sent: the Pane is gone.',
      compose: 'Move to Composer',
    });
    expect(inputNoticeCopy({ ...notice, paneId: '%1' }, '%1')).toMatchObject({
      reason: 'Message not sent: the Pane is gone. The Composer keeps it.',
      compose: null,
    });
    expect(inputNoticeCopy(held('%1', { message: true }), '%1')).toMatchObject({
      reason: 'Message not sent: it has Enter or a control key.',
      compose: 'Edit in Composer',
    });
  });

  it('cuts a long preview at 120 characters', () => {
    const { preview } = inputNoticeCopy(held('%1', { preview: '漢'.repeat(300) }), '%1');
    expect(preview).toBe(`${'漢'.repeat(120)}…`);
  });
});

describe('typed keys that did not reach their Pane, as a notice', () => {
  const noop = () => {};
  const of = (kind: 'held' | 'discarded' | 'lost', compose: string | null): ScreenNotice =>
    heldKeysNotice({ key: 'k', kind, copy: { preview: 'ls\n', reason: 'Not sent', compose }, at: 5, onDiscard: noop, onCompose: noop, onSend: noop, sendDisabled: true, onClose: noop });
  const eventOf = (notice: ScreenNotice) => {
    if (notice.kind !== 'event') throw new Error('expected an Event');
    return notice;
  };

  it('is an Event that Discard, Move to Composer or Send closes, with no ✕', () => {
    const held = eventOf(of('held', 'Move to Composer'));
    expect(held.close.by).toBe('action');
    expect(held.close.actions.map((a) => a.label)).toEqual(['Discard', 'Move to Composer', 'Send']);
    expect(held.close.actions[2]).toMatchObject({ disabled: true });
    expect(held.close.actions.map((a) => a.prominent)).toEqual([false, false, undefined]);
    expect(eventOf(of('held', null)).close.actions.map((a) => a.label)).toEqual(['Discard', 'Send']);
  });

  it('is an Event with ✕, and Move to Composer when the keys can go there, once they are discarded', () => {
    const gone = eventOf(of('discarded', 'Move to Composer'));
    expect(gone.close.by).toBe('x');
    expect(gone.close.actions.map((a) => a.label)).toEqual(['Move to Composer']);
    expect(eventOf(of('discarded', null)).close.actions).toEqual([]);
    expect(eventOf(of('lost', null)).close).toMatchObject({ by: 'x', actions: [] });
  });

  it('orders by the time of the keys', () => {
    expect(eventOf(of('held', null)).at).toBe(5);
  });
});
