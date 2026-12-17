import { useEffect, useMemo } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { destinationRows, listedWindows, type DestinationRow, type OnScreen } from '@/domain/destinations';
import type { TitleRow } from '@/domain/title-rows';
import type { BrowserTab } from '@/browser/tabs';
import { macPages, phonePages, type PhonePage } from '@/domain/window-pages';
import type { OpenPages } from '@/hooks/use-open-pages';
import type { AttachState } from '@/tmux/attach';
import type { TopicDetail } from '@/topics/topic-detail';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the Edge Drawer lists while it is open, for useTitleSheet.
 *
 * It lists each Window's Phone Tabs after its Panes (ADR 0068), and up to two
 * Mac Tabs of the Window on screen above the last row (ADR 0079). The Mac's
 * Tabs are the ones the Host pushed, so the drawer reads nothing from the Host
 * and waits for no push: with `macTabs` null, a Host CLI that pushes none, it
 * has no Mac row.
 *
 * It writes to the log which row it marks as on screen, each time that
 * changes while it is open: the drawer closes at each lift, so the e2e reads
 * the mark there.
 */
export function useEdgeDrawerRows({ open, state, topic, titleRows, onScreen, openPages, macTabs }: {
  open: boolean;
  state: AttachState | null;
  topic: TopicDetail | null;
  titleRows: TitleRow[];
  onScreen: OnScreen;
  /** The Phone Tabs and the titles the phone saw. */
  openPages: OpenPages;
  /** The pushed web Tabs of the Window on screen, or null when the Host did not push them. */
  macTabs: BrowserTab[] | null;
}) {
  const rows = useMemo((): DestinationRow[] => {
    if (!open || !state) return [];
    const windowId = state.topology.activeWindow?.id;
    return destinationRows({
      topic: state.topic ? topic?.label ?? null : null,
      rows: titleRows,
      attachedSession: state.sessionName,
      panes: state.topology.panes,
      pages: pagesByWindow(titleRows, openPages),
      mac: windowId === undefined || macTabs === null ? null : {
        window: windowId,
        pages: macPages(macTabs, openPages.phoneTabs.filter((tab) => tab.window === windowId), openPages.titles),
      },
      onScreen,
    });
  }, [open, state, topic, titleRows, openPages, onScreen, macTabs]);

  const hereKey = rows.find((row) => 'here' in row && row.here)?.key ?? null;
  useEffect(() => {
    if (open) say(`the Edge Drawer marks ${hereKey ?? 'no row'} as on screen`);
  }, [open, hereKey]);

  return rows;
}

/** The Phone Tabs of each Window the drawer lists, in the order they opened. */
function pagesByWindow(titleRows: TitleRow[], open: OpenPages): ReadonlyMap<string, PhonePage[]> {
  return new Map(listedWindows(titleRows).map((window) => [
    window,
    phonePages([], open.phoneTabs.filter((tab) => tab.window === window), open.titles),
  ]));
}
