import { hostHeaderState } from '@/domain/host-header';
import { hostStatus, statusSpoken, onCards, homeLine, statusItemText, type HostStatus } from '@/domain/host-status';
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

  it('keeps the first read quiet and shows an update, install or try as work', () => {
    expect(hostStatus(input({ text: 'Updating…', tryAgain: false, busy: true }))).toMatchObject({ kind: 'working', tryAgain: false });
    expect(hostStatus(input({ text: 'Connecting to 10.0.0.2…', tryAgain: false, busy: true }))).toMatchObject({ kind: 'working' });
    expect(hostStatus(input({ text: hostHeaderTextOfFirstRead(), tryAgain: false }))).toBeNull();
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

describe('the line below Hosts', () => {
  const wait = (stage: 'slow' | 'not-answering' | 'needs-you', name = 'Dev Host') =>
    hostStatus({ ...input({ text: '', tryAgain: false }), hostId: name, name,
      outage: { hostId: name, cause: { kind: 'host' }, since: 0, stage } })!;

  it('uses the worst stage, with a single action for all the Hosts at that stage', () => {
    const slow = wait('slow');
    const down = wait('not-answering');
    const first = wait('needs-you');
    const second = wait('needs-you', 'Mini');
    expect(homeLine([])).toBeNull();
    expect(homeLine([slow])).toMatchObject({ text: 'Dev Host is slow', retry: [] });
    expect(homeLine([slow, down])).toMatchObject({ text: 'Dev Host not answering', retry: [] });
    expect(homeLine([slow, first, second])).toEqual({ text: 'No answer · Try now', failed: true, retry: ['Dev Host', 'Mini'] });
  });

  it('dims only the records of the affected service', () => {
    const record = wait('slow');
    const tmux = { ...record, outage: { ...record.outage!, cause: { kind: 'tmux' as const } } };
    expect(onCards(tmux, 'topic')).toBeUndefined();
    expect(onCards(tmux, 'session')).toBe(tmux);
    const server = { ...record, outage: { ...record.outage!, cause: { kind: 'host-server' as const } } };
    expect(onCards(server, 'topic')).toBe(server);
    expect(onCards(server, 'session')).toBeUndefined();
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
