import type { InputNotice } from '@/tmux/input-lane';

import type { ScreenNotice } from '@/domain/screen-notice';

import { heldKeysNotice, inputNoticeCopy, shownInputNotice } from './input-notice-copy';

const held = (paneId: string, over: Partial<Extract<InputNotice, { kind: 'held' }>> = {}): Extract<InputNotice, { kind: 'held' }> => ({
  kind: 'held',
  paneId,
  preview: 'ls -la⏎',
  at: 0,
  reasons: ['risky-keys'],
  draft: { text: 'ls -la\n', dropped: [] },
  message: false,
  ...over,
});

describe('which notice the screen shows', () => {
  const waiting: InputNotice = { kind: 'waiting', paneId: '%1', preview: 'a' };
  const discarded: InputNotice = { kind: 'discarded', paneId: '%2', preview: 'b', at: 0, reason: 'pane-gone', message: false };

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
  it('names each reason that the keys were not sent', () => {
    expect(inputNoticeCopy(held('%1', { reasons: ['stale', 'program-changed'] }), '%1').reason).toBe(
      'Not sent: it was typed more than 30 seconds ago, the Pane runs another program now.',
    );
  });

  it('says that the new Pane they were typed for was not made, and for which Pane they wait', () => {
    expect(inputNoticeCopy(held('%1', { reasons: ['verb-refused'] }), '%1').reason).toBe(
      'Not sent: it was typed for a new Pane, and tmux did not make one.',
    );
    expect(inputNoticeCopy(held('%1', { reasons: ['verb-refused'] }), '%2').reason).toBe(
      'Typed in another Pane. Not sent: it was typed for a new Pane, and tmux did not make one.',
    );
  });

  it('names the keys that Move to Composer drops, before the tap', () => {
    expect(inputNoticeCopy(held('%1'), '%1').compose).toBe('Move to Composer');
    expect(inputNoticeCopy(held('%1', { draft: { text: 'x', dropped: ['↑', '^C'] } }), '%1').compose).toBe(
      'Move to Composer, without ↑ ^C',
    );
  });

  it('offers no Move to Composer for keys that leave the Draft empty, such as a clear', () => {
    const clear = held('%1', { preview: 'Clear', draft: { text: '', dropped: ['Clear'] } });
    expect(inputNoticeCopy(clear, '%1')).toMatchObject({
      preview: 'Clear',
      reason: 'Not sent: it has Enter or a control key.',
      compose: null,
    });
  });

  it('says so when the keys are for another Pane', () => {
    expect(inputNoticeCopy(held('%2'), '%1').reason).toBe(
      'Typed in another Pane. Not sent: it has Enter or a control key.',
    );
  });

  it('says why keys were discarded', () => {
    const notice = { kind: 'discarded', paneId: '%1', preview: 'abc', at: 0, reason: 'server-restarted', message: false } as const;
    expect(inputNoticeCopy(notice, '%1')).toMatchObject({
      preview: 'abc',
      reason: 'Discarded: tmux started again on the Host.',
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
  const of = (kind: 'held' | 'discarded', compose: string | null): ScreenNotice =>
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
  });

  it('orders by the time of the keys', () => {
    expect(eventOf(of('held', null)).at).toBe(5);
  });
});
