import { useEffect, useMemo, useState } from 'react';

import { readBrowserTabs } from '@/browser/read-browser-tabs';
import { pushedWebTabs, type BrowserTab, type BrowserTabs } from '@/browser/tabs';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { destinationRows, listedWindows, type DestinationRow, type DrawerPage, type OnScreen } from '@/domain/destinations';
import type { TitleRow } from '@/domain/title-rows';
import { macPages, phonePages } from '@/domain/window-pages';
import type { OpenPages } from '@/hooks/use-open-pages';
import type { Attach, AttachState } from '@/tmux/attach';
import { useAttachHolder } from '@/tmux/attach-context';
import type { TopicDetail } from '@/topics/topic-detail';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the Edge Drawer lists while it is open, for useTitleSheet.
 *
 * It lists each Window's Phone Tabs first, then the Mac's other Tabs (ADR 0068). It shows the Tabs that the Host Server pushed with each Window it lists, so
 * they are in the first frame and change while the drawer is open. For a
 * Window with no pushed Tabs, a Host CLI that does not push them, it reads them
 * each time the drawer opens, one read per Window, and shows them as they
 * arrive (ADR 0050). A read that fails, or comes back after the drawer closed
 * or the Attach changed, shows nothing.
 *
 * It writes to the log which row it marks as on screen, each time that
 * changes while it is open: the drawer closes at each lift, so the e2e reads
 * the mark there.
 */
export function useEdgeDrawerRows({ open, revision, attach, state, hostId, topic, titleRows, pushed, onScreen, openPages }: {
  open: boolean;
  /** The chooser's revision while it is open, which each read is checked against. */
  revision: number | null;
  attach: Attach | null;
  state: AttachState | null;
  hostId: string | undefined;
  topic: TopicDetail | null;
  titleRows: TitleRow[];
  /** The Tabs that the Host Server pushed, by Window id. */
  pushed: ReadonlyMap<string, BrowserTabs>;
  onScreen: OnScreen;
  /** The pages open on this phone, which each Window lists ahead of the Mac's Tabs. */
  openPages: OpenPages;
}) {
  const holder = useAttachHolder();
  const [tabs, setTabs] = useState<{ revision: number; byWindow: ReadonlyMap<string, BrowserTab[]> } | null>(null);

  const windowsKey = open ? listedWindows(titleRows).filter((window) => pushedWebTabs(pushed, window) === null).join(' ') : '';
  useEffect(() => {
    if (!open || revision === null || !hostId || windowsKey === '') return;
    let current = true;
    for (const window of windowsKey.split(' ')) {
      void readBrowserTabs(hostId, window).then((read) => {
        if (!current || holder.current() !== attach || read.kind !== 'listed' || read.tabs.length === 0) return;
        setTabs((previous) => {
          const byWindow = new Map(previous?.revision === revision ? previous.byWindow : []);
          byWindow.set(window, read.tabs);
          return { revision, byWindow };
        });
      });
    }
    return () => { current = false; };
  }, [open, revision, hostId, windowsKey, attach, holder]);

  const tabsByWindow = useMemo(() => {
    const byWindow = new Map(tabs?.revision === revision ? tabs.byWindow : NO_TABS);
    for (const window of pushed.keys()) {
      const web = pushedWebTabs(pushed, window);
      if (web !== null) byWindow.set(window, web);
    }
    return byWindow;
  }, [tabs, revision, pushed]);

  const rows = useMemo((): DestinationRow[] => {
    if (!open || !state) return [];
    return destinationRows({
      topic: state.topic ? topic?.label ?? null : null,
      rows: titleRows,
      attachedSession: state.sessionName,
      panes: state.topology.panes,
      pages: pagesByWindow(titleRows, tabsByWindow, openPages),
      onScreen,
    });
  }, [open, state, topic, titleRows, tabsByWindow, openPages, onScreen]);

  const hereKey = rows.find((row) => 'here' in row && row.here)?.key ?? null;
  useEffect(() => {
    if (open) say(`the Edge Drawer marks ${hereKey ?? 'no row'} as on screen`);
  }, [open, hereKey]);

  return rows;
}

/** The pages of each Window the drawer lists: its Phone Tabs and the Mac's other Tabs, in row order. */
function pagesByWindow(titleRows: TitleRow[], tabs: ReadonlyMap<string, BrowserTab[]>, open: OpenPages): ReadonlyMap<string, DrawerPage[]> {
  return new Map(listedWindows(titleRows).map((window) => {
    const macTabs = tabs.get(window) ?? [];
    const phoneTabs = open.phoneTabs.filter((tab) => tab.window === window);
    return [window, [...phonePages(macTabs, phoneTabs, open.titles), ...macPages(macTabs, phoneTabs, open.titles)]];
  }));
}

const NO_TABS: ReadonlyMap<string, BrowserTab[]> = new Map();
