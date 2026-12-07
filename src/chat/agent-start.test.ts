import { slowStartIn, slowStartLine, startingLine, START_HINT_MS } from './agent-start';

describe('when a start is slow', () => {
  const start = { agent: 'claude', since: 1000 };

  it('counts START_HINT_MS from the Host\'s since, in the phone\'s time', () => {
    expect(slowStartIn(start, 0, 1_000_000 + 4_000, 0)).toBe(START_HINT_MS - 4_000);
    expect(slowStartIn(start, 0, 1_000_000 + START_HINT_MS, 0)).toBe(0);
    expect(slowStartIn(start, 0, 1_000_000 + 60_000, 0)).toBe(0);
  });

  it('moves with the offset of the Host\'s clock from the phone\'s', () => {
    // The Host's clock is 5 s ahead of the phone's, so the start began 5 s earlier by the phone's clock than its since says.
    expect(slowStartIn(start, 0, 1_000_000 + 4_000, 5_000)).toBe(START_HINT_MS - 4_000 - 5_000);
  });

  it('counts from when the phone showed the start when the Host gave no since', () => {
    expect(slowStartIn({ agent: 'codex', since: null }, 50_000, 53_000, 0)).toBe(START_HINT_MS - 3_000);
  });
});

describe('the lines of a start', () => {
  it('names the Agent by its display name', () => {
    expect(startingLine('claude')).toBe('Starting Claude Code…');
    expect(slowStartLine('codex')).toBe('Codex is taking long to start. It can be waiting for an answer in its terminal.');
  });
});
