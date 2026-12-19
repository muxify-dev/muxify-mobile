import { nextRefresh, NO_REFRESH, type RefreshInput, type RefreshState } from '@/domain/host-refresh';

const run = (...steps: Partial<RefreshInput>[]): RefreshState =>
  steps.reduce<RefreshState>((state, step) => nextRefresh(state, { cached: false, listed: false, seenNotLive: false, ...step }), NO_REFRESH);

describe('nextRefresh', () => {
  it('counts the first push after the cached Listing of an app start', () => {
    expect(run({ cached: true }, { cached: true, seenNotLive: true }, { listed: true }).count).toBe(1);
  });

  it('counts the push of a Host that showed as not live', () => {
    expect(run({ listed: true }, { seenNotLive: true }, { seenNotLive: true, cached: true }, { listed: true }).count).toBe(1);
  });

  it('does not count a new subscription that showed no state, even through a doubt', () => {
    expect(run({ listed: true }, { cached: true }, { listed: true }, { cached: true }, { listed: true }).count).toBe(0);
  });

  it('does not count a Host that was never seen, though the Host shows it connects', () => {
    expect(run({ seenNotLive: true }, { listed: true }).count).toBe(0);
  });

  it('settles when a state shows over a Listing that is current: no state change follows its own count', () => {
    const state = run({ listed: true }, { listed: true, seenNotLive: true });
    expect(nextRefresh(state, { cached: false, listed: true, seenNotLive: true })).toBe(state);
  });

  it('counts each return once', () => {
    expect(run({ listed: true }, { seenNotLive: true }, { listed: true }, { seenNotLive: true }, { listed: true }).count).toBe(2);
  });
});
