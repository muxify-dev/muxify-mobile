import type { Pane } from '@/tmux/tmux-client';

import { titleWindows, type TitleRow, type TitleWindowRow } from './title-rows';
import type { MacPage, PhonePage } from './window-pages';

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
  | { kind: 'tab'; key: string; session: string; window: TitleWindowRow; page: DrawerPage; here: boolean };

/** A page row of the drawer: a Phone Tab, or a Browser Tab of the Mac that the phone has not opened. */
export type DrawerPage = PhonePage | MacPage;

/** The URL that names a page row: the Phone Tab's link, or the Mac Tab's URL. */
export function drawerPageUrl(page: DrawerPage): string {
  return 'phone' in page ? page.phone.url : page.tab.url;
}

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
  /**
   * The pages of each Window, by Window id, in row order: its Phone Tabs, then
   * the Mac's other Tabs. A Window not read yet has only its Phone Tabs.
   */
  pages: ReadonlyMap<string, DrawerPage[]>;
  onScreen: OnScreen;
}

/**
 * The Edge Drawer's rows, in reading order: the Topic the Attach holds, or
 * the attached Session when it holds none, with every Window, the Panes of
 * the Window on screen and the pages of each Window: its Phone Tabs, then the
 * Mac's other Tabs. Nothing of other Topics or Sessions: the Host Screen
 * reaches those.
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
  return rows;
}

function pushWindow(rows: DestinationRow[], input: DestinationInput, session: string, window: TitleWindowRow) {
  const pages = input.pages.get(window.id) ?? [];
  // One Pane is the Window itself: a row for it would go nowhere new.
  const paneRows = window.current && input.panes.length > 1;
  const screen = input.onScreen;
  const terminal = window.current && screen.kind === 'pane';
  const shown = window.current && screen.kind === 'tab' ? pages.find((page) => 'phone' in page && page.phone.url === screen.url) : undefined;
  rows.push({ kind: 'window', key: `window:${session}:${window.id}`, session, window, here: terminal && !paneRows });
  if (paneRows) {
    for (const pane of input.panes) rows.push({ kind: 'pane', key: `pane:${pane.id}`, pane, here: terminal && pane.active });
  }
  for (const page of pages) {
    rows.push({ kind: 'tab', key: `tab:${window.id}:${drawerPageUrl(page)}`, session, window, page, here: page === shown });
  }
}

/** The Window ids the drawer lists. */
export function listedWindows(rows: TitleRow[]): string[] {
  return titleWindows(rows).map((window) => window.id);
}
