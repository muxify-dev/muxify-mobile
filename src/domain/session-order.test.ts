import { arrange, freeze, type SessionEntry } from './session-order';

const RANK: Record<string, number> = { a: 0, b: 1 };

const entry = (hostId: string, name: string, activity: number | undefined, position = 0): SessionEntry =>
  ({ key: `${hostId}:${name}`, hostId, hostRank: RANK[hostId]!, position, name, activity });

const keys = (entries: readonly SessionEntry[]) => entries.map((each) => each.key);

describe('the order of the Sessions of every Host', () => {
  it('puts the most recent activity first across Hosts', () => {
    const sorted = arrange(null, [entry('a', 'old', 10), entry('b', 'new', 30), entry('a', 'mid', 20)]);

    expect(keys(sorted)).toEqual(['b:new', 'a:mid', 'a:old']);
  });

  it('breaks a tie by the Host order in Settings, then by name', () => {
    const sorted = arrange(null, [entry('b', 'x', 5), entry('a', 'z', 5), entry('a', 'y', 5)]);

    expect(keys(sorted)).toEqual(['a:y', 'a:z', 'b:x']);
  });

  it('puts the Sessions of a Host that gives no activity after the others, in its own order', () => {
    const sorted = arrange(null, [entry('a', 'second', undefined, 1), entry('a', 'first', undefined, 0), entry('b', 'live', 1)]);

    expect(keys(sorted)).toEqual(['b:live', 'a:first', 'a:second']);
  });
});

describe('the order that stays while the list is on screen', () => {
  const start = [entry('a', 'one', 30), entry('b', 'two', 20), entry('a', 'three', 10)];
  const frozen = freeze(null, start, ['a', 'b']);

  it('keeps the place of a Session whose activity changed', () => {
    const later = [entry('a', 'one', 30), entry('b', 'two', 20), entry('a', 'three', 99)];

    expect(keys(arrange(frozen, later))).toEqual(['a:one', 'b:two', 'a:three']);
  });

  it('puts a new Session of a Host that was seen at the end, whatever its activity', () => {
    const later = [...start, entry('b', 'fresh', 500)];

    expect(keys(arrange(frozen, later))).toEqual(['a:one', 'b:two', 'a:three', 'b:fresh']);
  });

  it('lets a Session that is gone leave and the others keep their places', () => {
    expect(keys(arrange(frozen, [start[0]!, start[2]!]))).toEqual(['a:one', 'a:three']);
  });

  it('keeps new Sessions where they came when the list settles again', () => {
    const first = freeze(frozen, [...start, entry('b', 'fresh', 500)], ['a', 'b']);
    const second = freeze(first, [...start, entry('b', 'fresh', 500), entry('a', 'fresher', 900)], ['a', 'b']);

    expect(second.keys).toEqual(['a:one', 'b:two', 'a:three', 'b:fresh', 'a:fresher']);
  });

  it('draws the Sessions of a Host that answers later among the others by activity', () => {
    const alone = freeze(null, [entry('a', 'one', 30), entry('a', 'three', 10)], ['a']);
    const both = [entry('a', 'one', 30), entry('a', 'three', 10), entry('b', 'two', 20)];

    expect(keys(arrange(alone, both))).toEqual(['a:one', 'b:two', 'a:three']);
  });

  it('is the same object while nothing changed, so a state can hold it', () => {
    expect(freeze(frozen, start, ['a', 'b'])).toBe(frozen);
  });

  it('draws the Sessions of a Host that answered with no Session and lists them later by activity', () => {
    const first = freeze(null, [entry('a', 'one', 10)], ['a', 'b']);
    const later = [entry('a', 'one', 10), entry('b', 'new', 99), entry('b', 'old', 5)];

    expect(keys(arrange(freeze(first, later, ['a', 'b']), later))).toEqual(['b:new', 'a:one', 'b:old']);
  });

  it('draws the Sessions of a Host that was hidden and is shown again by activity', () => {
    const both = [entry('a', 'one', 10), entry('b', 'two', 20)];
    const first = freeze(null, both, ['a', 'b']);
    const hidden = freeze(first, [both[0]!], ['a']);
    const back = [entry('a', 'one', 10), entry('b', 'two', 20), entry('b', 'three', 99)];

    expect(freeze(hidden, back, ['a', 'b']).keys).toEqual(['b:three', 'b:two', 'a:one']);
  });

  it('settles again from nothing, as when the list comes on screen anew', () => {
    const later = [entry('a', 'one', 30), entry('b', 'two', 20), entry('a', 'three', 99)];

    expect(freeze(null, later, ['a', 'b']).keys).toEqual(['a:three', 'a:one', 'b:two']);
  });
});
