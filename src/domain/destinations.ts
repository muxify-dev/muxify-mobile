import type { Pane } from '@/tmux/tmux-client';

import { titleWindows, type TitleRow, type TitleWindowRow } from './title-rows';
import type { PhonePage } from './window-pages';

/**
 * One row of the Edge Drawer. Each kind but `topic` is a Destination: a pick
 * on it goes there.
 *
 * `session` is the Session the row sits under, so a pick names it even when
 * it is the attached one. `here` is true on the one row that the screen under
 * the drawer shows, and on no row when the drawer does not list it.
 */
export type DestinationRow =
  | { kind: 'topic'; key: string; label: string }
  | { kind: 'session'; key: string; name: string; current: boolean }
  | { kind: 'window'; key: string; session: string; window: TitleWindowRow; here: boolean }
  | { kind: 'pane'; key: string; pane: Pane; here: boolean }
  | { kind: 'tab'; key: string; session: string; window: TitleWindowRow; page: PhonePage; here: boolean }
  /** Opens the Title Sheet, where the Mac's Tabs and Close are. It is not a place to go to. */
  | { kind: 'manage'; key: 'manage'; label: 'Manage' };

/**
 * What the screen under the drawer shows: the active Pane of the Window on
 * screen, on the Terminal Screen, or the page of a Phone Tab, on the Web View.
 * `url` is the link of the Phone Tab, as the Place keeps it, and not the page
 * the Web View followed a link to.
 */
export type OnScreen = { kind: 'pane' } | { kind: 'tab'; url: string };

/** The Terminal Screen's: one value, so a hook that depends on it does not run again. */
export const ON_PANE: OnScreen = { kind: 'pane' };

export interface DestinationInput {
  /** The label of the Topic the Attach holds, or null when it holds none. */
  topic: string | null;
  /** What the Title Sheet's Windows list shows: the Topic's Sessions with their Windows, or the attached Session's Windows. */
  rows: TitleRow[];
  attachedSession: string;
  /** The Panes of the Window on screen. */
  panes: Pane[];
  /** The Phone Tabs of each Window, by Window id, in row order: see phonePages. A Window with none has none. */
  pages: ReadonlyMap<string, PhonePage[]>;
  onScreen: OnScreen;
}

/**
 * The Edge Drawer's rows, in reading order: the Topic the Attach holds, or
 * the attached Session when it holds none, with every Window, the Panes of
 * the Window on screen and the Phone Tabs of each Window. The Mac's Browser
 * Tabs are in the Title Sheet, which Manage opens (ADR 0069). Nothing of other
 * Topics or Sessions: the Host Screen reaches those.
 *
 * One row at most is `here`: the shown Phone Tab on the Web View, else the
 * active Pane when the Panes are listed, else the Window on screen. A shown
 * page that is not listed makes no row `here`: a mark on the Window would say
 * the terminal is on screen.
 */
export function destinationRows(input: DestinationInput): DestinationRow[] {
  const rows: DestinationRow[] = [];
  if (input.topic !== null) rows.push({ kind: 'topic', key: 'topic', label: input.topic });
  for (const row of input.rows) {
    if (row.kind === 'window') {
      pushWindow(rows, input, row.session ?? input.attachedSession, row);
      continue;
    }
    rows.push({ kind: 'session', key: `session:${row.name}`, name: row.name, current: row.current });
    for (const window of row.windows) pushWindow(rows, input, row.name, window);
  }
  rows.push({ kind: 'manage', key: 'manage', label: 'Manage' });
  return rows;
}

function pushWindow(rows: DestinationRow[], input: DestinationInput, session: string, window: TitleWindowRow) {
  const pages = input.pages.get(window.id) ?? [];
  // One Pane is the Window itself: a row for it would go nowhere new.
  const paneRows = window.current && input.panes.length > 1;
  const screen = input.onScreen;
  const terminal = window.current && screen.kind === 'pane';
  const shown = window.current && screen.kind === 'tab' ? pages.find((page) => page.phone.url === screen.url) : undefined;
  rows.push({ kind: 'window', key: `window:${session}:${window.id}`, session, window, here: terminal && !paneRows });
  if (paneRows) {
    for (const pane of input.panes) rows.push({ kind: 'pane', key: `pane:${pane.id}`, pane, here: terminal && pane.active });
  }
  for (const page of pages) {
    rows.push({ kind: 'tab', key: `tab:${window.id}:${page.phone.url}`, session, window, page, here: page === shown });
  }
}

/** The Window ids the drawer lists. */
export function listedWindows(rows: TitleRow[]): string[] {
  return titleWindows(rows).map((window) => window.id);
}
