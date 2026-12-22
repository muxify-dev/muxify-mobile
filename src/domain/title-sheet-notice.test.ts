import { titleSheetNotice, titleSheetScreenNotice } from './title-sheet-notice';

const unreachable = { kind: 'host-unreachable', detail: 'The Host did not answer in time.' } as const;
const refused = { kind: 'authentication', detail: 'No key matched.' } as const;

describe('the Title Sheet notice', () => {
  it('is the Host Problem alone when the Host refused and the Topic read met it too, with one Try again for every read', () => {
    expect(titleSheetNotice({ actionError: undefined, problem: refused, hostName: 'mac', topic: { kind: 'failed', error: 'Topics are unavailable on this Host: no Host Server runs on its Connection.', last: null } }))
      .toEqual({ kind: 'read', text: 'mac did not accept the Identity. No key matched.', retry: 'host' });
  });

  it('is nothing for a lost link that a retry can mend: that is the Link Watch\'s Wait, and no Blocker (R10)', () => {
    expect(titleSheetNotice({ actionError: undefined, problem: unreachable, hostName: 'mac', topic: { kind: 'failed', error: 'Topics are unavailable on this Host: no Host Server runs on its Connection.', last: null } }))
      .toBeNull();
  });

  it('answers the last tap first, with nothing to try again', () => {
    expect(titleSheetNotice({ actionError: { message: 'The Session is gone.', at: 7 }, problem: unreachable, hostName: 'mac', topic: undefined }))
      .toEqual({ kind: 'act', text: 'The Session is gone.', at: 7 });
  });

  it('says a Topic the Host refused, and tries that read again', () => {
    expect(titleSheetNotice({ actionError: undefined, problem: null, hostName: 'mac', topic: { kind: 'failed', error: 'no such Topic', last: null } }))
      .toEqual({ kind: 'read', text: 'no such Topic', retry: 'topic' });
  });

  it('is nothing when every read answered', () => {
    expect(titleSheetNotice({ actionError: undefined, problem: null, hostName: 'mac', topic: undefined })).toBeNull();
  });
});

describe('the Title Sheet notice as a Screen Notice', () => {
  const run = { retrying: false, onRetryHost: jest.fn(), onRetryTopic: jest.fn(), onClose: jest.fn() };

  it('is nothing when the sheet says nothing', () => {
    expect(titleSheetScreenNotice(null, run)).toBeNull();
  });

  it('is a Blocker with the Try again of the Host read, which is running while it runs', () => {
    const notice = titleSheetScreenNotice({ kind: 'read', text: 'Could not reach mac', retry: 'host' }, { ...run, retrying: true });
    expect(notice).toMatchObject({ kind: 'blocker', title: 'Could not reach mac', retrying: true });
    notice?.kind === 'blocker' && notice.actions[0]!.onPress();
    expect(run.onRetryHost).toHaveBeenCalledTimes(1);
  });

  it('is a Blocker with the Try again of the Topic read, which never says it runs', () => {
    const notice = titleSheetScreenNotice({ kind: 'read', text: 'no such Topic', retry: 'topic' }, { ...run, retrying: true });
    expect(notice).toMatchObject({ kind: 'blocker', retrying: false });
    notice?.kind === 'blocker' && notice.actions[0]!.onPress();
    expect(run.onRetryTopic).toHaveBeenCalledTimes(1);
  });

  it('is an Event that its ✕ closes, for the answer to the last tap', () => {
    const notice = titleSheetScreenNotice({ kind: 'act', text: 'The Session is gone.', at: 7 }, run);
    expect(notice).toMatchObject({ kind: 'event', title: 'The Session is gone.', at: 7, close: { by: 'x' } });
    notice?.kind === 'event' && notice.close.by === 'x' && notice.close.onClose();
    expect(run.onClose).toHaveBeenCalledTimes(1);
  });
});
