/**
 * The link under a column of one painted row of a Pane, read from tmux.
 *
 * This is the answer for a Pane whose program listens for the mouse: ghostty
 * takes every mouse move there for the program's, so the Surface cannot say
 * what is under the finger. The row comes from `capture-pane -e`, with its
 * colours; an OSC 8 link that tmux kept is found by its span, and any other
 * text that is an http or https URL is found by its shape.
 */

// An escape sequence that has no cells (a colour, a cursor move), an OSC 8
// link mark with the URL it opens, any other OSC, or one cell of text.
const TOKENS = /\u001b\[[0-9;:?]*[A-Za-z]|\u001b\]8;[^;\u0007\u001b]*;([^\u0007\u001b]*)(?:\u0007|\u001b\\)|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|([^\u001b])/gu;
const URL_SHAPE = /https?:\/\/[^\s<>"'`]+/g;
// What ends a sentence, not a URL.
const SENTENCE_END = /[.,;:!?)\]}]+$/;

/**
 * The link under a column of one row of a capture, with the rows that tmux
 * wrapped into it joined, so that a URL wider than the Pane opens whole.
 * `wraps[i]` says that row i goes on in row i + 1.
 */
export function linkInRows(rows: Uint8Array[], wraps: boolean[], index: number, column: number): string | null {
  const row = rows[index];
  if (row === undefined) return null;
  let first = index;
  while (first > 0 && wraps[first - 1] === true) first -= 1;
  let last = index;
  while (last < rows.length - 1 && wraps[last] === true) last += 1;
  const group = rows.slice(first, last + 1);
  const before = group.slice(0, index - first).reduce((cells, part) => cells + visibleText(part).length, 0);
  const joined = new Uint8Array(group.reduce((size, part) => size + part.length, 0));
  group.reduce((at, part) => (joined.set(part, at), at + part.length), 0);
  return linkInRow(joined, before + column);
}

function visibleText(row: Uint8Array): string {
  let visible = '';
  for (const token of new TextDecoder().decode(row).matchAll(TOKENS)) {
    if (token[2] !== undefined) visible += token[2];
  }
  return visible;
}

export function linkInRow(row: Uint8Array, column: number): string | null {
  const text = new TextDecoder().decode(row);
  let visible = '';
  const marked: { url: string; from: number; to: number }[] = [];
  let open: { url: string; from: number } | null = null;

  for (const token of text.matchAll(TOKENS)) {
    if (token[2] !== undefined) {
      visible += token[2];
    } else if (token[1] !== undefined) {
      if (open) marked.push({ ...open, to: visible.length });
      open = token[1] === '' ? null : { url: token[1], from: visible.length };
    }
  }
  if (open) marked.push({ ...open, to: visible.length });

  const hit = marked.find((span) => span.from <= column && column < span.to);
  if (hit) return hit.url;

  for (const found of visible.matchAll(URL_SHAPE)) {
    const url = found[0].replace(SENTENCE_END, '');
    const from = found.index ?? 0;
    if (from <= column && column < from + url.length) return url;
  }
  return null;
}
