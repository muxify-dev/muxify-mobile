import { hostHeaderState } from '@/domain/host-header';
import { hostStatus, statusSpoken, onCards, statusButtonHint, statusButtonSymbol, statusItemText, type HostStatus } from '@/domain/host-status';
import { TOPICS_UNASKED, type HostTopics } from '@/topics/host-topics';

const status = (kind: HostStatus['kind'], text: string, tryAgain = true, name = 'Dev Host'): HostStatus => ({ hostId: name, name, kind, text, tryAgain });
const input = (state: { text: string; tryAgain: boolean; busy?: true }, over: { problem?: boolean; topics?: HostTopics } = {}) =>
  ({ hostId: 'h', name: 'Dev Host', state, problem: over.problem ?? false, topics: over.topics ?? TOPICS_UNASKED });

describe('hostStatus', () => {
  it('is none while the Host is live or its Topics are unavailable', () => {
    expect(hostStatus(input({ text: '', tryAgain: false }))).toBeNull();
    expect(hostStatus(input({ text: 'Topics unavailable', tryAgain: false }))).toBeNull();
  });

  it('calls a Host Problem and a failed first read a problem, with Try again', () => {
    expect(hostStatus(input({ text: 'Could not reach Dev Host · 2 min', tryAgain: true }, { problem: true }))).toMatchObject({ kind: 'problem', tryAgain: true });
    expect(hostStatus(input({ text: 'boom', tryAgain: true }, { topics: { kind: 'failed', error: 'boom', last: null } as HostTopics }))).toMatchObject({ kind: 'problem' });
  });

  it('calls a Listing that is not updated so, with Try again', () => {
    expect(hostStatus(input({ text: 'Not updated · 3 min', tryAgain: true }))).toMatchObject({ kind: 'not-updated', tryAgain: true });
  });

  it('calls a read, an update, an install and a try work, with no Try again', () => {
    expect(hostStatus(input({ text: 'Updating…', tryAgain: false, busy: true }))).toMatchObject({ kind: 'working', tryAgain: false });
    expect(hostStatus(input({ text: 'Connecting to 10.0.0.2…', tryAgain: false, busy: true }))).toMatchObject({ kind: 'working' });
    expect(hostStatus(input({ text: hostHeaderTextOfFirstRead(), tryAgain: false }))).toMatchObject({ kind: 'working' });
  });
});

function hostHeaderTextOfFirstRead(): string {
  return hostHeaderState({
    listing: { phase: 'loading' } as never, topics: TOPICS_UNASKED, freshness: { kind: 'live' } as never, problem: null,
    held: true, now: 0, trying: null, address: 'a', lastTry: null,
  }).text;
}

describe('statusItemText', () => {
  it('names the Host once and ends with Try again when there is one', () => {
    expect(statusItemText(status('problem', 'Could not reach Dev Host · 2 min'))).toBe('Could not reach Dev Host · 2 min · Try again');
    expect(statusItemText(status('not-updated', 'Not updated · 3 min'))).toBe('Dev Host · Not updated · 3 min · Try again');
    expect(statusItemText(status('working', 'Installing Muxify…', false))).toBe('Dev Host · Installing Muxify…');
  });
});

describe('statusSpoken', () => {
  it('says the state with the Host once, in words to read aloud', () => {
    expect(statusSpoken(status('problem', 'Could not reach Dev Host · 2 min'))).toBe('Could not reach Dev Host, 2 min');
    expect(statusSpoken(status('not-updated', 'Not updated · 3 min'))).toBe('Dev Host, Not updated, 3 min');
  });
});

describe('statusButtonHint', () => {
  it('says the worst state, then the order changes that wait', () => {
    expect(statusButtonHint([status('working', 'x', false), status('not-updated', 'y')], 0)).toBe('A Host is not updated');
    expect(statusButtonHint([status('not-updated', 'y'), status('problem', 'z')], 0)).toBe('A Host has a problem');
    expect(statusButtonHint([status('working', 'x', false)], 1)).toBe('A Host is working. 1 change waits for Show');
    expect(statusButtonHint([], 3)).toBe('3 changes wait for Show');
  });
});

describe('statusButtonSymbol', () => {
  it('shows the worst state', () => {
    expect(statusButtonSymbol([status('working', 'x', false), status('not-updated', 'y')])).toBe('clock.badge.exclamationmark');
    expect(statusButtonSymbol([status('not-updated', 'y'), status('problem', 'z')])).toBe('exclamationmark.triangle');
    expect(statusButtonSymbol([status('working', 'x', false)])).toBe('arrow.triangle.2.circlepath');
  });
});

describe('onCards', () => {
  it('keeps a problem and a stale Listing for the cards, and leaves work to the bar', () => {
    expect(onCards(status('problem', 'x'))).toBeDefined();
    expect(onCards(status('not-updated', 'x'))).toBeDefined();
    expect(onCards(status('working', 'x', false))).toBeUndefined();
    expect(onCards(null)).toBeUndefined();
  });
});
