import { useState } from 'react';

/**
 * `value`, or the one this hook gave last time when every field is the same
 * (compared with `Object.is`, one level deep). A hook of the screen makes a new
 * object of the same fields in each render; this keeps one identity for what
 * a `useMemo` downstream depends on, with no deep compare.
 */
export function useShallowStable<T extends object | null>(value: T): T {
  const [kept, setKept] = useState(value);
  if (kept === value || sameFields(kept, value)) return kept;
  setKept(value);
  return value;
}

function sameFields(a: object | null, b: object | null): boolean {
  if (a === null || b === null) return false;
  const left = Object.entries(a);
  return left.length === Object.keys(b).length && left.every(([key, field]) => Object.is(field, (b as Record<string, unknown>)[key]));
}
