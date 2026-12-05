import { linkInRow, linkInRows } from './row-links';

const row = (text: string) => new TextEncoder().encode(text);

describe('the link under a column of a painted row', () => {
  it('finds a plain URL by the columns it covers', () => {
    const line = row('see https://example.dev/docs for more');
    expect(linkInRow(line, 4)).toBe('https://example.dev/docs');
    expect(linkInRow(line, 26)).toBe('https://example.dev/docs');
    expect(linkInRow(line, 3)).toBeNull();
    expect(linkInRow(line, 28)).toBeNull();
  });

  it('leaves the end of a sentence out of the URL', () => {
    expect(linkInRow(row('go to http://127.0.0.1:8080/a.'), 10)).toBe('http://127.0.0.1:8080/a');
  });

  it('counts the cells and not the colour around them', () => {
    const line = row('\u001b[1;34mhttps://a.dev/x\u001b[0m tail');
    expect(linkInRow(line, 0)).toBe('https://a.dev/x');
    expect(linkInRow(line, 18)).toBeNull();
  });

  it('finds an OSC 8 link by its text, whatever the text says', () => {
    const line = row('\u001b]8;;https://a.dev/page\u001b\\open page A\u001b]8;;\u001b\\ after');
    expect(linkInRow(line, 3)).toBe('https://a.dev/page');
    expect(linkInRow(line, 12)).toBeNull();
  });

  it('says none for a row of text, and for a file link it reads as text', () => {
    expect(linkInRow(row('no link in this row'), 3)).toBeNull();
    expect(linkInRow(row('file:///tmp/x.txt'), 3)).toBeNull();
  });
});

describe('the link under a column of rows that tmux wrapped', () => {
  it('opens the whole URL from a tap on either of its rows', () => {
    const rows = [row('a https://exam'), row('ple.dev/long/pa'), row('th done'), row('next')];
    const wraps = [true, true, false, false];
    expect(linkInRows(rows, wraps, 0, 5)).toBe('https://example.dev/long/path');
    expect(linkInRows(rows, wraps, 1, 3)).toBe('https://example.dev/long/path');
    expect(linkInRows(rows, wraps, 2, 0)).toBe('https://example.dev/long/path');
    expect(linkInRows(rows, wraps, 2, 4)).toBeNull();
    expect(linkInRows(rows, wraps, 3, 1)).toBeNull();
  });

  it('does not join a row that tmux did not wrap', () => {
    const rows = [row('https://a.dev/x'), row('tail')];
    expect(linkInRows(rows, [false, false], 1, 1)).toBeNull();
    expect(linkInRows(rows, [false, false], 0, 3)).toBe('https://a.dev/x');
  });
});
