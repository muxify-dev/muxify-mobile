const MOVES = /\x1b\[([\d;]*)([ABHdr])|\x1b\[[?>=]?[\d;:]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()].|\x1bM|\x1b[^[\]()]|\n/g;

/**
 * Follows the row of the cursor through what tmux writes to a terminal of `rows` rows.
 *
 * The Surface does not tell its cursor. tmux draws a prompt in its status line, which the phone keeps out of sight,
 * and leaves the cursor there while the prompt is open.
 */
export function createCursorRow(rows: number): { read(bytes: Uint8Array): number } {
  let row = 0;
  let bottom = rows - 1;
  let rest = '';
  const decoder = new TextDecoder();
  return {
    read(bytes) {
      const text = rest + decoder.decode(bytes, { stream: true });
      let end = 0;
      for (const match of text.matchAll(MOVES)) {
        end = match.index + match[0].length;
        const [whole, values, kind] = match;
        const [first = 0, second = 0] = (values ?? '').split(';').map(Number);
        if (whole === '\n') row = row === bottom ? row : Math.min(rows - 1, row + 1);
        else if (whole === '\x1bM') row = Math.max(0, row - 1);
        else if (kind === 'H' || kind === 'd') row = Math.max(1, first) - 1;
        else if (kind === 'A') row = Math.max(0, row - Math.max(1, first));
        else if (kind === 'B') row = Math.min(rows - 1, row + Math.max(1, first));
        else if (kind === 'r') [row, bottom] = [0, (second || rows) - 1];
      }
      const cut = text.lastIndexOf('\x1b');
      rest = cut >= end ? text.slice(cut) : '';
      return row;
    },
  };
}
