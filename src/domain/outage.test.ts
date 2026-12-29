import { ASK_MS, BACKOFF_MS, GRACE_MS } from '@/tmux/link-watch';

import { loadingWords, nextStageAt, outageNotice, outageOf, touches, waitNote, type Cause, type OutageWait } from './outage';

describe('the note of a wait that does not end', () => {
  it('says nothing at first, then that it takes long, too long, and what to check', () => {
    const said = [0, 7_999, 8_000, 17_999, 18_000, 59_999, 60_000, 600_000].map((elapsed) => waitNote(elapsed));
    const [long, tooLong, check] = [said[2], said[4], said[6]];
    expect(said).toEqual([null, null, long, long, tooLong, tooLong, check, check]);
    expect(long).toBe('This is taking longer than usual.');
    expect(tooLong).toBe('This is taking too long. Something may be wrong.');
    expect(check).toBe('Still no answer. Check that the Host is on and that this phone is online.');
  });

  it('names each time that the words change, and then none', () => {
    const changes: number[] = [];
    for (let at = nextStageAt(0); at !== null; at = nextStageAt(at)) changes.push(at);
    expect(changes).toEqual([8_000, 18_000, 60_000]);
  });

  it('follows the limits of the Link Watch', () => {
    const quickTries = BACKOFF_MS.slice(0, -1).reduce((sum, ms) => sum + ms, 0);
    const first = nextStageAt(0)!;
    expect(first).toBe(ASK_MS);
    expect(nextStageAt(first)).toBe(quickTries);
    expect(quickTries).toBeGreaterThan(GRACE_MS);
  });
});

const wait: OutageWait = { hostId: 'host-a', since: 500, cause: { kind: 'host' }, refused: false };

describe('one Outage', () => {
  it('counts from the start of the wait and gives each place its words', () => {
    expect(outageOf(wait, 8_499)).toBeNull();
    const stages = [8_500, 18_500, 60_500].map((now) => outageOf(wait, now)!);
    expect(stages.map((one) => one.stage)).toEqual(['slow', 'not-answering', 'needs-you']);
    expect(stages.map((one) => loadingWords(one.stage, 'Dev Host'))).toEqual([
      'This is taking longer than usual.',
      'Dev Host does not answer. Trying again.',
      'Still no answer. Check that Dev Host is on and that this phone is online.',
    ]);
    const list = stages.map((one) => outageNotice(one, 'Dev Host'));
    expect(list.map((one) => one.text)).toEqual(['Dev Host is slow', 'Dev Host not answering', 'No answer · Try now']);
    expect(list.map((one) => one.kind)).toEqual(['busy', 'busy', 'problem']);
    expect(stages.map((one) => outageNotice(one, 'Dev Host', [], 'session').text))
      .toEqual(['Reconnecting', 'Host not answering', 'No answer · Try now']);
  });

  it('shows a refusal at once with its fix', () => {
    const outage = outageOf({ ...wait, cause: { kind: 'sign-in' }, refused: true }, 500)!;
    const action = { id: 'edit-host', label: 'Edit Host', onPress: jest.fn() };
    expect(outageNotice(outage, 'Dev Host', [action])).toMatchObject({
      kind: 'problem', text: 'Sign-in refused · Edit Host', more: { title: 'Dev Host did not accept the sign-in.', actions: [action] },
    });
  });

  const kinds = ['host', 'session', 'window', 'topic', 'tab'] as const;
  it.each<[Cause, readonly string[]]>([
    [{ kind: 'host' }, kinds],
    [{ kind: 'sign-in' }, kinds],
    [{ kind: 'tmux' }, ['session', 'window']],
    [{ kind: 'host-server' }, ['topic', 'tab']],
    [{ kind: 'page', tabId: 'x' }, ['tab']],
  ])('touches only the records of %j on this Host', (cause, expected) => {
    const outage = outageOf({ ...wait, cause }, 60_500)!;
    expect(kinds.filter((kind) => touches(outage, { kind, id: 'x', hostId: 'host-a' }))).toEqual(expected);
    expect(kinds.filter((kind) => touches(outage, { kind, id: 'x', hostId: 'host-b' }))).toEqual([]);
    if (cause.kind === 'page') expect(touches(outage, { kind: 'tab', id: 'y', hostId: 'host-a' })).toBe(false);
  });
});
