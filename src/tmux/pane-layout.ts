import type { Pane } from './tmux-client';

/**
 * A size in points: what a container or a Surface was laid out at.
 *
 * Here rather than written out at each of the half-dozen places that take one,
 * because a width and a height travelling together this often is a type asking
 * to exist.
 */
export interface Extent {
  width: number;
  height: number;
}

/** Where one Pane's Surface goes, in points. */
export interface PaneBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The size of the Window the Panes are laid out in, in cells. */
export interface WindowGrid {
  cols: number;
  rows: number;
}

/**
 * How big the Window is, read from where its Panes end.
 *
 * tmux tiles a Window exactly, so the far edge of the rightmost Pane is the
 * Window's width and the bottom of the lowest one is its height — including
 * the single cell tmux keeps between neighbours for the separator. That makes
 * the Layout string self-describing: nothing has to be asked for, and nothing
 * has to be remembered from a Surface that may not be mounted.
 */
export function windowGridOf(panes: Pane[]): WindowGrid | undefined {
  let cols = 0;
  let rows = 0;
  for (const pane of panes) {
    if (pane.width <= 0 || pane.height <= 0) continue;
    cols = Math.max(cols, pane.left + pane.width);
    rows = Math.max(rows, pane.top + pane.height);
  }
  return cols > 0 && rows > 0 ? { cols, rows } : undefined;
}

/**
 * Where each Pane's Surface belongs inside a container, in points.
 *
 * One cell metric for the whole Window, taken from the container and the grid
 * rather than from any Surface — which is what keeps the Panes on the same
 * baseline. Sizing each Surface to its own share independently would let two
 * neighbours round to different cell heights, and a split whose halves are a
 * pixel out of step is the kind of thing that reads as a rendering bug.
 *
 * The cell tmux keeps between neighbours is shared out rather than left empty.
 * It is where tmux would draw a separator line for a client that renders one,
 * and this one does not — so leaving it showed a strip of ground between the
 * Panes, which reads as two windows rather than one split. Each neighbour
 * takes half of it, which closes the seam and leaves both Surfaces a whisker
 * under their own cell count, so each still reports the width tmux is wrapping
 * for. Taking the whole cell would round them a column *wider* than the Pane,
 * and then nothing would wrap where tmux wrapped it.
 */
export function paneBoxes(
  panes: Pane[],
  container: Extent,
): Map<string, PaneBox> {
  const boxes = new Map<string, PaneBox>();
  const grid = windowGridOf(panes);
  if (!grid || container.width <= 0 || container.height <= 0) return boxes;

  const cellWidth = container.width / grid.cols;
  const cellHeight = container.height / grid.rows;

  // Edges are rounded, not sizes. A fractional width is rounded down to whole
  // pixels when it is laid out, and a Pane a third of a point short of 24
  // cells is a Pane of 23 — which then wraps every line tmux wrote for 24.
  // Rounding where the Panes meet keeps each one a whole number of points wide
  // and stops the loss compounding across a split.
  for (const pane of panes) {
    if (pane.width <= 0 || pane.height <= 0) continue;
    const left = edge(pane.left, grid.cols, cellWidth, container.width, true);
    const top = edge(pane.top, grid.rows, cellHeight, container.height, true);
    boxes.set(pane.id, {
      left,
      top,
      width: edge(pane.left + pane.width, grid.cols, cellWidth, container.width, false) - left,
      height: edge(pane.top + pane.height, grid.rows, cellHeight, container.height, false) - top,
    });
  }
  return boxes;
}

/**
 * Where one edge of a Pane sits in points.
 *
 * An edge against the Window's own border is that border exactly, so nothing
 * is lost at the outside. An edge against a neighbour moves half a cell into
 * the separator between them, so the two meet in the middle of it and no
 * ground shows through.
 */
function edge(
  cells: number,
  extentCells: number,
  cellSize: number,
  extent: number,
  leading: boolean,
): number {
  if (cells <= 0) return 0;
  if (cells >= extentCells) return extent;
  return Math.round((cells + (leading ? -0.5 : 0.5)) * cellSize);
}

/**
 * The grid a container of this size holds, at the cell metric a Window of this
 * grid implies.
 *
 * What the Client's size is recomputed from when the container changes — the
 * keyboard rising, a rotation. A split mounts no Surface that spans the whole
 * Window, so there is nothing to report the new grid; it is worked out from
 * the cell size instead, which the font fixes and a resize does not change.
 */
export function gridForContainer(
  cell: Extent,
  container: Extent,
): WindowGrid | undefined {
  if (cell.width <= 0 || cell.height <= 0) return undefined;
  const cols = Math.floor(container.width / cell.width);
  const rows = Math.floor(container.height / cell.height);
  return cols > 0 && rows > 0 ? { cols, rows } : undefined;
}

/**
 * Which cell a point lands in, 1-based as SGR counts them.
 *
 * By the cell the Surface reported, never by dividing the Pane by its grid.
 * That division is the obvious thing and it is wrong, because the grid does
 * not fill the Pane: it is a whole number of cells and the Pane is whatever
 * the layout gave it, so there is a strip left over. Dividing spreads that
 * strip evenly over every row instead of leaving it where it is, and the error
 * grows with the row number.
 *
 * Measured on an iPhone 17 Pro, a Pane 717 points tall at 40 rows: the cell is
 * 17.67 points and the division says 17.93. A quarter of a point a row, which
 * is nothing at the top and a whole row by the bottom — so a tap on the last
 * row landed on the one above it, and a terminal application's buttons, which
 * are at the bottom, could not be pressed.
 *
 * The grid starts at the Pane's top left: the Surface sets ghostty's padding
 * to zero, and ghostty puts the whole leftover strip at the far edge.
 *
 * Falls back to the division before any Surface has reported a cell, which is
 * a frame or two at most and better than refusing the tap.
 *
 * Clamped to the grid: a tap in the leftover strip at the far edge belongs to
 * the last cell rather than to one that is not there.
 */
export function cellOf(
  point: number,
  cell: number | undefined,
  extent: number,
  cells: number,
): number {
  const size = cell && cell > 0 ? cell : extent / cells;
  return Math.min(cells, Math.max(1, Math.floor(point / size) + 1));
}

/**
 * How far the Window is slid up under the keyboard, in points.
 *
 * The normal screen keeps its full Window height. See ADR 0008. The container
 * clips it, and this moves the row in sight above the keyboard. A Pane with
 * three lines on it is not slid at all, because sliding it would put them behind the
 * status bar and show sixteen blank rows in their place. A Pane with the
 * cursor on its last row is slid by the whole of what the keyboard covers,
 * which is the shape a full terminal has always had with the keyboard up.
 *
 * Half a row of headroom under the cursor, so that the descenders of the line
 * being typed stay clear of the keys.
 *
 * Before a Surface has said how big a cell is, or before the Pane's cursor has
 * been read, the whole of the hidden height: a Pane whose shape is not known
 * yet is most likely a full one, and a full one is slid all the way.
 */
export function windowSlide(
  visibleHeight: number,
  windowHeight: number,
  cell: Extent | null,
  rowInSight: number | null,
): number {
  const hidden = Math.max(0, windowHeight - visibleHeight);
  if (hidden === 0) return 0;
  if (!cell || cell.height <= 0 || rowInSight === null || rowInSight < 0) return hidden;
  const cursorBottom = (rowInSight + 1.5) * cell.height;
  const slid = Math.min(hidden, Math.max(0, cursorBottom - visibleHeight));
  // Within a row of the end, all the way. The container is not a whole number
  // of rows, so a cursor on the last row would otherwise stop a strip short of
  // the bottom and leave that strip of the Window's ground under the keys.
  return hidden - slid < cell.height ? hidden : slid;
}

/** Where a Temporary Client's terminal goes: the Window in its place, and the status line in sight only while the cursor is in it. */
export function overlayTop(
  visibleHeight: number,
  cell: Extent | null,
  { rows, statusRows, statusOnTop, rowInSight }: { rows: number; statusRows: number; statusOnTop: boolean; rowInSight: number },
): number {
  const height = cell?.height ?? 0;
  if (!statusOnTop) return -windowSlide(visibleHeight, (rows + (rowInSight < rows ? 0 : statusRows)) * height, cell, rowInSight);
  if (rowInSight < statusRows) return 0;
  return -statusRows * height - windowSlide(visibleHeight, rows * height, cell, rowInSight - statusRows);
}

/** Covers the partial row at the top without moving the last row below the keys. */
export function clippedRowHeight(slide: number, cell: Extent | null): number {
  if (slide <= 0 || !cell || cell.height <= 0) return 0;
  return Math.ceil(slide / cell.height) * cell.height - slide;
}

/** The smallest place that holds what a Placeholder says and its two actions. */
const PLACEHOLDER_ROOM: Extent = { width: 160, height: 64 };

/**
 * Where the Placeholders of `count` taps go, in the part of the Window that the
 * keyboard leaves in sight.
 *
 * `split` is the Pane that tmux divides and the direction of the oldest tap: the
 * new Pane takes the right or the lower half of it. Null is a new Pane that
 * fills the Window, as a New Window does, and as a split does with Zoom on.
 * The Placeholders share that place, one under the other. A place too small for
 * their words and actions grows over the old Pane.
 */
export function placeholderBox(area: Extent, split: { pane: PaneBox; direction: 'right' | 'down' } | null, count: number): PaneBox {
  if (!split) return { left: 0, top: 0, ...area };
  const { pane, direction } = split;
  const top = Math.max(0, pane.top);
  const right = Math.min(area.width, pane.left + pane.width);
  const bottom = Math.min(area.height, pane.top + pane.height);
  const half = direction === 'right'
    ? { width: pane.width / 2, height: bottom - top }
    : { width: pane.width, height: (bottom - top) / 2 };
  const width = Math.min(area.width, Math.max(PLACEHOLDER_ROOM.width, half.width));
  const height = Math.min(area.height, Math.max(PLACEHOLDER_ROOM.height * count, half.height));
  return { left: Math.max(0, right - width), top: Math.max(0, bottom - height), width, height };
}
