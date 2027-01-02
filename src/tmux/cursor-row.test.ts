import { createCursorRow } from './cursor-row';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('createCursorRow', () => {
  it.each([
    ['an address', '\x1b[5;3Hx', 4],
    ['the home of no numbers', '\x1b[7;1H\x1b[H', 0],
    ['a row alone', '\x1b[9d', 8],
    ['lines down to the last row', '\x1b[1;1H' + '\n'.repeat(30), 19],
    ['moves up and down', '\x1b[10;1H\x1b[3A\x1b[B', 7],
    ['lines at the end of a scroll region', '\x1b[1;5r\x1b[5;1H\n\n', 4],
    ['a title with a letter of a move in it', '\x1b[3;1H\x1b]0;[9;9H\x07', 2],
    ['colours and modes', '\x1b[3;1H\x1b[38;2;1;2;3m\x1b[?25h\x1b(B', 2],
  ])('reads %s', (_name, text, row) => {
    expect(createCursorRow(20).read(bytes(text))).toBe(row);
  });

  it('reads a move that comes in two parts', () => {
    const cursor = createCursorRow(20);
    cursor.read(bytes('\x1b[1'));
    expect(cursor.read(bytes('2;4H'))).toBe(11);
  });
});
