import { nextRefresh, NO_REFRESH, type RefreshInput, type RefreshState } from '@/domain/host-refresh';

const run = (...steps: Partial<RefreshInput>[]): RefreshState =>
  steps.reduce<RefreshState>((state, step) => nextRefresh(state, { cached: false, listed: false, lineShown: false, ...step }), NO_REFRESH);

describe('nextRefresh', () => {
  it('counts the first push after the cached Listing of an app start', () => {
    expect(run({ cached: true }, { cached: true, lineShown: true }, { listed: true }).count).toBe(1);
  });

  it('counts the push of a Host that the strip showed as not live', () => {
    expect(run({ listed: true }, { lineShown: true }, { lineShown: true, cached: true }, { listed: true }).count).toBe(1);
  });

  it('does not count a new subscription that no line showed, even through a doubt', () => {
    expect(run({ listed: true }, { cached: true }, { listed: true }, { cached: true }, { listed: true }).count).toBe(0);
  });

  it('does not count a Host that was never seen, though the strip says it connects', () => {
    expect(run({ lineShown: true }, { listed: true }).count).toBe(0);
  });

  it('settles when the line shows over a Listing that is current: no state change follows its own count', () => {
    const state = run({ listed: true }, { listed: true, lineShown: true });
    expect(nextRefresh(state, { cached: false, listed: true, lineShown: true })).toBe(state);
  });

  it('counts each return once', () => {
    expect(run({ listed: true }, { lineShown: true }, { listed: true }, { lineShown: true }, { listed: true }).count).toBe(2);
  });
});
