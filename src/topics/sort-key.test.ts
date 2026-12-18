import cases from '@/ssh/__fixtures__/sort-key-cases.json';

import { compareKeys, keyBetween, LONGEST_PUT, newKeyBetween, parseSortKey, type SortKey } from './sort-key';

const key = (text: string) => parseSortKey(text)!;
const orNull = (text: string | null) => (text === null ? null : key(text));

describe('keyBetween, against the cases the desktop pins', () => {
  it.each(cases.between)('$lower and $upper give $expected', ({ lower, upper, expected }) => {
    expect(keyBetween(orNull(lower), orNull(upper))).toBe(expected);
  });
});

describe('parseSortKey', () => {
  it('takes the digits 0-9A-Za-z that do not end in 0', () => {
    expect(parseSortKey('3k')).toBe('3k');
    expect(parseSortKey('a0V')).toBe('a0V');
  });

  it.each(['', '30', '0', 'a-b', 'é', 5, null, undefined])('refuses %p', (value) => {
    expect(parseSortKey(value)).toBeNull();
  });
});

describe('compareKeys', () => {
  it('compares byte by byte, so a capital sorts before a small letter and a digit before both', () => {
    const sorted = ['b', 'a', 'B', 'A', '9', '10'].sort(compareKeys);
    expect(sorted).toEqual(['10', '9', 'A', 'B', 'a', 'b']);
  });
});

describe('newKeyBetween', () => {
  const sequence = (...digits: number[]) => {
    let at = 0;
    return () => digits[at++ % digits.length]!;
  };

  it('ends the middle key in the 2 digits the source gives', () => {
    expect(newKeyBetween(key('a1'), key('a2'), sequence(0, 0))).toBe('a1V01');
  });

  it('is strictly between its neighbours, whatever the digits', () => {
    for (const [lower, upper] of [['a1', 'a2'], ['V', 'V1'], ['1', '10001'], ['zz', null], [null, '1'], [null, null]] as const) {
      for (const digits of [[0, 0], [61, 61], [30, 7]]) {
        const made = newKeyBetween(orNull(lower), orNull(upper), sequence(...digits))!;
        if (lower !== null) expect(compareKeys(lower, made)).toBeLessThan(0);
        if (upper !== null) expect(compareKeys(made, upper)).toBeLessThan(0);
        expect(parseSortKey(made)).toBe(made);
      }
    }
  });

  it('keeps room below an upper key that the plain between key is a prefix of', () => {
    // between(V, V1) is V0V; V0V is not a prefix of V1, but between(a, a0V..) can be. Walk a long chain of moves into one gap.
    let upper: SortKey = key('V1');
    for (let move = 0; move < 20; move += 1) {
      const made = newKeyBetween(key('V'), upper, sequence(61, 61))!;
      expect(compareKeys(made, upper)).toBeLessThan(0);
      upper = made;
    }
  });

  it('gives no key that a Host would refuse for its length', () => {
    let upper: SortKey = key('V1');
    let made: SortKey | null = upper;
    for (let move = 0; move < 400 && made !== null; move += 1) {
      upper = made;
      made = newKeyBetween(key('V'), upper);
    }
    expect(made).toBeNull();
    expect(upper.length).toBeLessThanOrEqual(LONGEST_PUT);
  });
});
