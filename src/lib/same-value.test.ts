import { sameValue } from './same-value';

describe('sameValue', () => {
  it('is true for equal data in other objects', () => {
    expect(sameValue({ a: [1, { b: 'x' }], c: null }, { a: [1, { b: 'x' }], c: null })).toBe(true);
  });

  it.each([
    ['a changed leaf', { a: [1, 2] }, { a: [1, 3] }],
    ['a longer array', [1], [1, 2]],
    ['an extra key', { a: 1 }, { a: 1, b: 2 }],
    ['an array and an object', [], {}],
    ['a null and an object', null, {}],
  ])('is false for %s', (_, a, b) => {
    expect(sameValue(a, b)).toBe(false);
  });

  it('is true for the same Map and false for two Maps', () => {
    const map = new Map();
    expect(sameValue(map, map)).toBe(true);
    expect(sameValue(new Map(), new Map())).toBe(false);
  });
});
