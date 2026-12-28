import { useEffect, useMemo } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { destinationRows, listedWindows, type DestinationRow, type OnScreen } from '@/domain/destinations';
import type { TitleRow } from '@/domain/title-rows';
import { pushedWebTabs, type BrowserTabs } from '@/browser/tabs';
import { tabRows, type TabRow } from '@/domain/window-pages';
import type { OpenPages } from '@/hooks/use-open-pages';
import type { AttachState } from '@/tmux/attach';
import type { TopicDetail } from '@/topics/topic-detail';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the Edge Drawer lists while it is open, for useTitleSheet.
 *
 * It lists the Tabs that are loaded on the phone after each Window's Panes,
 * and up to two others of the Window on screen above the last row (ADR 0107).
 * The Tabs are the ones the Host pushed, so the drawer reads nothing from the
 * Host and waits for no push. A Host CLI that pushes none gives the phone's
 * own pages only.
 *
 * It writes to the log which row it marks as on screen, each time that
 * changes while it is open: the drawer closes at each lift, so the e2e reads
 * the mark there.
 */
export function useEdgeDrawerRows({ open, state, topic, titleRows, onScreen, openPages, pushed }: {
  open: boolean;
  state: AttachState | null;
  topic: TopicDetail | null;
  titleRows: TitleRow[];
  onScreen: OnScreen;
  /** The Phone Tabs and the titles the phone saw. */
  openPages: OpenPages;
  pushed: ReadonlyMap<string, BrowserTabs>;
}) {
  const rows = useMemo((): DestinationRow[] => {
    if (!open || !state) return [];
    return destinationRows({
      topic: state.topic ? topic?.label ?? null : null,
      rows: titleRows,
      attachedSession: state.sessionName,
      panes: state.topology.panes,
      tabs: tabsByWindow(titleRows, pushed, openPages),
      onScreen,
    });
  }, [open, state, topic, titleRows, openPages, onScreen, pushed]);

  const hereKey = rows.find((row) => 'here' in row && row.here)?.key ?? null;
  useEffect(() => {
    if (open) say(`the Edge Drawer marks ${hereKey ?? 'no row'} as on screen`);
  }, [open, hereKey]);

  return rows;
}

function tabsByWindow(titleRows: TitleRow[], pushed: ReadonlyMap<string, BrowserTabs>, open: OpenPages): ReadonlyMap<string, TabRow[]> {
  return new Map(listedWindows(titleRows).map((window) => [window, tabRows(window, pushedWebTabs(pushed, window), open.phoneTabs, open.titles)]));
}
