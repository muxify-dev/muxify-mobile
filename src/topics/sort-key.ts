/**
 * A card's place in its Host's Board, as the Host keeps it (desktop ADR 0138):
 * a string of the digits `0-9A-Za-z` that never ends in `0`, compared byte by
 * byte. Every Host keeps its keys on one scale, so the cards of all Hosts sort
 * in one list. This file is the phone's copy of the Host's `SortKey`: the same
 * "between" rule, tested against the same cases (`sort-key-cases.json`).
 */

export type SortKey = string & { readonly __brand: 'SortKey' };

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

/** The longest key that a Host takes in `put_card` (desktop ADR 0139) and as `after` (desktop ADR 0152). */
export const LONGEST_PUT = 64;

/** The key a value is, or null for what the Host would not send as one. Parsed once, where the snapshot comes in. */
export function parseSortKey(value: unknown): SortKey | null {
  return typeof value === 'string' && /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(value) ? (value as SortKey) : null;
}

/** Byte order. A key is ASCII, so the code unit order of the strings is the byte order. */
export function compareKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

const valuesOf = (key: string): number[] => Array.from(key, (digit) => DIGITS.indexOf(digit));

/**
 * A key strictly between `lower` and `upper`; a null end is open. Needs
 * `lower < upper`. The middle digit where the two keys part, so `a0` and `a1`
 * give `a0V`: the Host's rule, digit for digit.
 */
export function keyBetween(lower: SortKey | null, upper: SortKey | null): SortKey {
  if (lower !== null && upper !== null && compareKeys(lower, upper) >= 0) throw new Error('keyBetween needs lower < upper');
  return fromValues(midpoint(lower === null ? [] : valuesOf(lower), upper === null ? null : valuesOf(upper)));
}

function midpoint(a: number[], b: number[] | null): number[] {
  if (b !== null) {
    let common = 0;
    while (common < b.length && (a[common] ?? 0) === b[common]) common += 1;
    if (common > 0) return [...b.slice(0, common), ...midpoint(a.slice(common), b.slice(common))];
  }
  const low = a[0] ?? 0;
  const high = b?.[0] ?? BASE;
  if (high - low > 1) return [Math.floor((low + high) / 2)];
  if (b !== null && b.length > 1) return [b[0]!];
  return [low, ...midpoint(a.slice(1), null)];
}

const fromValues = (values: readonly number[]): SortKey => values.map((value) => DIGITS[value]).join('') as SortKey;

/** A digit's value, 0 to 61. */
export type DigitSource = () => number;

export const randomDigit: DigitSource = () => Math.floor(Math.random() * BASE);

/**
 * A key for a card that a person put between two cards: strictly between
 * `lower` and `upper`, with 2 random digits, so two phones or a phone and a
 * Mac that put cards in the same gap get two keys. The key before the digits
 * is never a prefix of `upper`, so the digits cannot sort the key past it.
 * Null when the key is longer than a Host takes.
 */
export function newKeyBetween(lower: SortKey | null, upper: SortKey | null, digit: DigitSource = randomDigit): SortKey | null {
  let room = keyBetween(lower, upper);
  while (upper !== null && upper.startsWith(room)) room = keyBetween(lower, room);
  // The last digit is never 0, which a key may not end in.
  const key = `${room}${DIGITS[digit() % BASE]}${DIGITS[1 + (digit() % (BASE - 1))]}` as SortKey;
  return key.length <= LONGEST_PUT ? key : null;
}
