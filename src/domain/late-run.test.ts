import { answerAct, LATE_RUN, type Act } from './late-run';

const actions: Act[] = ['pick', 'split', 'new-window', 'stop', 'answer-approval', 'scroll-program'];

describe('when the Attach can run a tap', () => {
  it.each(actions)('refuses %s after a changed Host key, during a Session switch and after a stop', (act) => {
    expect(answerAct(act, { kind: 'waiting', for: 'host-key' })).toBe('host-key');
    expect(answerAct(act, { kind: 'waiting', for: 'switching' })).toBe('switching');
    expect(answerAct(act, { kind: 'stopped', reason: null })).toBe('stopped');
    expect(answerAct(act, { kind: 'open' })).toBe('now');
  });

  it.each(['connecting', 'reconnecting', 'restoring'] as const)('only holds picks and requests for a new Pane while %s', (phase) => {
    const typing = { kind: 'waiting', for: phase } as const;
    expect(answerAct('pick', typing)).toBe('waits');
    expect(answerAct('split', typing)).toBe('waits');
    expect(answerAct('new-window', typing)).toBe('waits');
    expect(answerAct('stop', typing)).toBe('needs-link');
    expect(answerAct('answer-approval', typing)).toBe('needs-link');
    expect(answerAct('scroll-program', typing)).toBe('needs-link');
  });

  it('limits Split and New Window to 30 seconds and keeps a pick until the link comes back', () => {
    expect(LATE_RUN.split).toEqual({ waits: 'for', ms: 30_000 });
    expect(LATE_RUN['new-window']).toEqual({ waits: 'for', ms: 30_000 });
    expect(LATE_RUN.pick).toEqual({ waits: 'until-linked' });
  });
});
