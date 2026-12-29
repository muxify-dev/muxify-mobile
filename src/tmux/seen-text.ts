import { rowText, selectionRows, type SelectionRow } from './selection-rows';

const LIMIT = 2000;
const decoder = new TextDecoder();

/** Each row keeps the paint and the words from the same capture. */
interface Row {
  paint: Uint8Array;
  copy: SelectionRow;
}

/** Keys count up from the top of the live screen. A gap means nobody saw those rows. */
export class SeenText {
  private rows = new Map<number, Row>();

  viewport([text, joined]: [string, string], cols: number, height: number): void {
    const rows = text.split('\n').slice(0, height);
    while (rows.length < height) rows.push('');
    const encoder = new TextEncoder();
    const lines = rows.map((row) => encoder.encode(row.trimEnd()));
    this.store(0, lines, selectionRows(rows, joined.split('\n'), 0, cols), true);
  }

  add(back: number, lines: Uint8Array[], cols: number, selection?: SelectionRow[]): void {
    if (!lines.length) return;
    const text = selection ?? selectionRows(lines.map((line) => decoder.decode(line)), [], 0, cols);
    this.store(back, lines, text, false);
  }

  private store(back: number, lines: Uint8Array[], text: SelectionRow[], plain: boolean): void {
    // When new lines push the screen up, keep the lines that left the top.
    if (back === 0) {
      const was = this.read(0, lines.length);
      const overlap = was.findIndex((row, i) => row.copy.text === text[0].text
        && was.slice(i).every((old, j) => old.copy.text === text[j].text));
      if (overlap > 0) this.shift(overlap);
    }
    lines.forEach((paint, i) => {
      const key = back - i;
      const copy = text[i];
      // The Surface gives us words only. Keep the paint from tmux until those words change.
      const saved = plain ? this.rows.get(key) : undefined;
      this.rows.set(key, { paint: saved && saved.copy.text === copy.text ? saved.paint : paint, copy });
    });
    if (this.rows.size > LIMIT) {
      const oldest = [...this.rows.keys()].sort((a, b) => b - a);
      for (const key of oldest.slice(0, this.rows.size - LIMIT)) this.rows.delete(key);
    }
  }

  read(back: number, count: number): Row[] {
    const result = [];
    for (let i = 0; i < count; i++) {
      const row = this.rows.get(back - i);
      if (!row) break;
      result.push(row);
    }
    return result;
  }

  /** A drag stops at the first missing row. */
  scroll(back: number, lines: number, height: number): number {
    const step = Math.sign(lines);
    let next = back;
    for (let i = 0; i < Math.abs(lines); i++) {
      if (step < 0 && next === 0) break;
      if (!this.rows.has(step > 0 ? next + 1 : next - height)) break;
      next += step;
    }
    return next;
  }

  shift(lines: number): void {
    if (lines) this.rows = new Map([...this.rows].map(([key, row]) => [key + lines, row]));
  }

  clear(): void {
    this.rows.clear();
  }
}

/** A full history can rotate without changing its size. Match words across the whole screen. */
export function findScreen(screen: string[], lines: Uint8Array[], oldest: number, previous: number): number | null {
  const text = lines.map((row) => rowText(decoder.decode(row)).trimEnd());
  let best: number | null = null;
  for (let i = 0; i + screen.length <= text.length; i++) {
    const back = oldest - i;
    if (best !== null && Math.abs(best - previous) <= Math.abs(back - previous)) continue;
    if (screen.every((row, j) => row.trimEnd() === text[i + j])) best = back;
  }
  return best;
}
