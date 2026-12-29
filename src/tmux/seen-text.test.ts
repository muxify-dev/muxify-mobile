import { SeenText } from './seen-text';

it('keeps only the newest 2,000 rows, even when the oldest arrive last', () => {
  const seen = new SeenText();
  const lines = Array.from({ length: 2001 }, (_, i) => new TextEncoder().encode(String(i)));
  seen.add(1999, lines.slice(1), 80);
  seen.add(2000, lines.slice(0, 1), 80);
  expect(seen.read(2000, 1)).toEqual([]);
  expect(seen.read(1999, 1)[0].copy.text).toBe('1');
  expect(seen.read(0, 1)[0].copy.text).toBe('2000');
});

it('retains the line pushed off the top of a live screen', () => {
  const seen = new SeenText();
  const bytes = (text: string) => new TextEncoder().encode(text);
  seen.add(0, ['a', 'b', 'c'].map(bytes), 80);
  seen.add(0, ['b', 'c', 'd'].map(bytes), 80);
  expect(seen.read(1, 4).map(({ copy }) => copy.text)).toEqual(['a', 'b', 'c', 'd']);
});
