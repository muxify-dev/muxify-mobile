import type { Pane } from '@/tmux/tmux-client';

import { titleWindows, type TitleRow, type TitleWindowRow } from './title-rows';
import type { TabRow } from './window-pages';

/** How many Tabs that are not loaded on the phone the drawer lists (ADR 0079). */
export const OTHER_ROWS = 2;

/**
 * One row of the Edge Drawer. Each kind but `topic` and `all-tabs` is a
 * Destination: a pick on it goes there.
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
  | { kind: 'tab'; key: string; session: string; window: TitleWindowRow; tab: TabRow; here: boolean }
  /** A Tab of the Window on screen that is not loaded on the phone: a pick loads it. It is never `here`. */
  | { kind: 'other'; key: string; tab: TabRow }
  /** Opens the Title Sheet at its Tabs. `hidden` is the Tabs of the Window on screen that the drawer does not list. It is not a place to go to. */
  | { kind: 'all-tabs'; key: 'all-tabs'; hidden: number };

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
  /** The Tabs of each Window, by Window id: see tabRows. A Window with none has none. */
  tabs: ReadonlyMap<string, TabRow[]>;
  onScreen: OnScreen;
}

/**
 * The Edge Drawer's rows, in reading order: the Topic the Attach holds, or
 * the attached Session when it holds none, with every Window, the Panes of
 * the Window on screen and the Tabs of each Window that are loaded on the
 * phone. Right above the last row are up to OTHER_ROWS other Tabs of the
 * Window on screen, and the last row, All tabs, opens the Title Sheet (ADR 0079). Nothing of other Topics or
 * Sessions: the Host Screen reaches those.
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
  const onScreen = titleWindows(input.rows).find((window) => window.current);
  const { shown, hidden } = pickOthers((onScreen && input.tabs.get(onScreen.id)) ?? []);
  for (const tab of shown) rows.push({ kind: 'other', key: `other:${tab.key}`, tab });
  rows.push({ kind: 'all-tabs', key: 'all-tabs', hidden });
  return rows;
}

/** The Tabs that are not loaded on the phone: the one that the Browser shows first, then the Browser's order, OTHER_ROWS at most; `hidden` is the rest. */
function pickOthers(tabs: readonly TabRow[]): { shown: TabRow[]; hidden: number } {
  const others = tabs.filter((tab) => tab.phone === null);
  const ordered = [...others.filter((row) => row.tab?.active), ...others.filter((row) => !row.tab?.active)];
  return { shown: ordered.slice(0, OTHER_ROWS), hidden: Math.max(ordered.length - OTHER_ROWS, 0) };
}

function pushWindow(rows: DestinationRow[], input: DestinationInput, session: string, window: TitleWindowRow) {
  const loaded = (input.tabs.get(window.id) ?? []).flatMap((tab) => (tab.phone ? [{ tab, url: tab.phone.url }] : []));
  // One Pane is the Window itself: a row for it would go nowhere new.
  const paneRows = window.current && input.panes.length > 1;
  const screen = input.onScreen;
  const terminal = window.current && screen.kind === 'pane';
  const shown = window.current && screen.kind === 'tab' ? loaded.find((each) => each.url === screen.url) : undefined;
  rows.push({ kind: 'window', key: `window:${session}:${window.id}`, session, window, here: terminal && !paneRows });
  if (paneRows) {
    for (const pane of input.panes) rows.push({ kind: 'pane', key: `pane:${pane.id}`, pane, here: terminal && pane.active });
  }
  for (const each of loaded) {
    rows.push({ kind: 'tab', key: `tab:${window.id}:${each.url}`, session, window, tab: each.tab, here: each === shown });
  }
}

/** The Window ids the drawer lists. */
export function listedWindows(rows: TitleRow[]): string[] {
  return titleWindows(rows).map((window) => window.id);
}
