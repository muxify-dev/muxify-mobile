import { useEffect, useMemo } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { destinationRows, listedWindows, type DestinationRow, type OnScreen } from '@/domain/destinations';
import type { TitleRow } from '@/domain/title-rows';
import { phonePages, type PhonePage } from '@/domain/window-pages';
import type { OpenPages } from '@/hooks/use-open-pages';
import type { AttachState } from '@/tmux/attach';
import type { TopicDetail } from '@/topics/topic-detail';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the Edge Drawer lists while it is open, for useTitleSheet.
 *
 * It lists each Window's Phone Tabs after its Panes (ADR 0068). Every row is
 * on the phone already, so the drawer reads nothing from the Host and waits for
 * no push: the Mac's Tabs are in the Title Sheet, where Manage leads.
 *
 * It writes to the log which row it marks as on screen, each time that
 * changes while it is open: the drawer closes at each lift, so the e2e reads
 * the mark there.
 */
export function useEdgeDrawerRows({ open, state, topic, titleRows, onScreen, openPages }: {
  open: boolean;
  state: AttachState | null;
  topic: TopicDetail | null;
  titleRows: TitleRow[];
  onScreen: OnScreen;
  /** The Phone Tabs and the titles the phone saw. */
  openPages: OpenPages;
}) {
  const rows = useMemo((): DestinationRow[] => {
    if (!open || !state) return [];
    return destinationRows({
      topic: state.topic ? topic?.label ?? null : null,
      rows: titleRows,
      attachedSession: state.sessionName,
      panes: state.topology.panes,
      pages: pagesByWindow(titleRows, openPages),
      onScreen,
    });
  }, [open, state, topic, titleRows, openPages, onScreen]);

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
