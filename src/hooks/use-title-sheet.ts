import { useLivePages } from '@/browser/live-pages-context';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { readBrowserTabs } from '@/browser/read-browser-tabs';
import { tabEditsOf, tabsWithEdits } from '@/browser/tab-edits';
import { tabsNamed } from '@/browser/tab-sync';
import { pushedWebTabs, pushedTabsByWindow, type BrowserTab } from '@/browser/tabs';
import { placeOwner, type PlaceTab } from '@/storage/records';
import type { TopicRow } from '@/components/host-screen-row-view';
import type { PreviewCard } from '@/components/picker-sheet';
import type { TitlePick, TitleSheetProps } from '@/components/title-sheet';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { lastAnswer } from '@/domain/host-listing';
import { hostScreenNotice, topicSections } from '@/domain/host-screen';
import { sheetMessages } from '@/domain/inline-notice';
import { UP } from '@/tmux/link-watch';
import type { InlineNotice } from '@/domain/inline-notice';
import { pickWindow } from '@/tmux/show-window';
import { titleSheetNotice, titleSheetScreenNotice, type ActError } from '@/domain/title-sheet-notice';
import type { DestinationRow, OnScreen } from '@/domain/destinations';
import { sessionTitleRows, titleWindows, type TitleRow, type TitleWindowRow } from '@/domain/title-rows';
import { openTopicRows } from '@/domain/topic-windows';
import { openRow, sheetTabs, type TabRow, type TabToOpen } from '@/domain/window-pages';
import { useEdgeDrawerRows } from '@/hooks/use-edge-drawer-rows';
import { useFailureEvent } from '@/hooks/use-failure-event';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { useHostEntry } from '@/hooks/use-host-entry';
import { usePendingAction } from '@/hooks/use-pending-action';
import { useOpenPages } from '@/hooks/use-open-pages';
import { listingWait } from '@/hooks/use-host-listing';
import { useOutage } from '@/hooks/use-outage';
import { useHostReading } from '@/hooks/use-host-reading';
import { useSessionActions, type SessionSheet } from '@/hooks/use-session-actions';
import { systemClock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import type { ChooserLists } from '@/settings/settings';
import { useChooserLists, useSettings } from '@/settings/settings-context';
import type { Attach, AttachState } from '@/tmux/attach';
import { beginPick, finishPick, moveToPick, waitingForLink, waitForLink } from '@/tmux/session-pick';
import { sessionSwitch } from '@/tmux/session-switch';
import { useAttachHolder } from '@/tmux/attach-context';
import { trimPreview } from '@/tmux/preview';
import { sessionOptionsMenu } from '@/topics/card-menu';
import { outageNotice, touches } from '@/domain/outage';
import type { TopicId } from '@/topics/environment';
import { readTopic } from '@/topics/read-topic';
import { lastTopic, topicSeedParam } from '@/topics/topic-detail';
import { sessionMenuCard, topicMenuCard } from '@/topics/topic-action';
import { local } from '@/topics/ask';
import { markTopicRead } from '@/topics/unread-on-visit';
import { MENU_ITEM, sessionActions, sessionOnHost, type SessionAction, type SessionOnHost, type WindowAction } from '@/topics/session-action';

const say = speakingAs(deviceLog(), 'screen');

/**
 * The chooser, open in one of its two presentations: the Title Sheet, from
 * the Header title, or the Edge Drawer, from the Grip. They share the picks,
 * the revision that a late answer is checked against, and the error a pick
 * leaves. `sessionsOnly` is the sheet opened by Choose a Session, on a
 * Session that has ended. `startAt` is where the Windows list starts: All
 * tabs of the Edge Drawer opens it at its Tabs (ADR 0079).
 */
type TitleSheetState =
  | { open: false }
  | { open: true; via: 'sheet' | 'drawer'; revision: number; error?: ActError; sessionsOnly?: boolean; startAt?: 'tabs' };

/** A move to a pick. See `choose` in useTitleSheet. */
type Choose = (pick: TitlePick, explicitTopic: boolean, then?: () => void, from?: 'sheet' | 'drawer', earlyPick?: symbol) => string | null;

export interface TitleSheetOptions {
  attach: Attach | null;
  state: AttachState | null;
  hostId: string | undefined;
  /** A page picked in the sheet or the drawer, which has closed: a Phone Tab to show. */
  onOpenTab: (tab: TabToOpen) => void;
  /**
   * The user went to another Window, Session or Topic from the sheet, which
   * has closed. `tab` is the Tab of the Place of a Topic or Session opened there.
   */
  onMoved?: (tab: PlaceTab | null) => void;
  /** The sheet is about to open: a screen closes its other sheets. */
  beforeOpen?: () => void;
  /** What the screen shows, for the Edge Drawer to mark that row. */
  onScreen: OnScreen;
}

function actError(error: unknown): ActError {
  return { message: describeError(error), at: systemClock.now() };
}

/**
 * The Title Sheet's and the Edge Drawer's state and what their picks do, for
 * each screen that has the Header: the Terminal Screen and the Web View. Each
 * renders `<TitleSheet>` with `sheet` and `<EdgeDrawer>` with `drawer`, so the
 * two screens cannot drift apart, and a pick in the drawer does what the
 * same pick in the sheet does.
 */
export function useTitleSheet({ attach, state, hostId, onOpenTab, onMoved, beforeOpen, onScreen }: TitleSheetOptions) {
  const holder = useAttachHolder();
  const navigation = useNavigation();
  const router = useRouter();
  const { appearance, palette: chrome } = useSettings();
  const [titleSheet, setTitleSheet] = useState<TitleSheetState>({ open: false });
  const chooserRevision = useRef(0);
  const move = useRef<AbortController | null>(null);
  const closeChooser = useCallback(() => {
    move.current?.abort();
    chooserRevision.current += 1;
    setTitleSheet({ open: false });
  }, []);
  const entered = useCallback((tab: PlaceTab | null = null) => {
    closeChooser();
    onMoved?.(tab);
  }, [closeChooser, onMoved]);

  const chooserLists = useChooserLists(hostId ?? '');
  const topicsOn = chooserLists.includes('topics');
  const windowsOn = chooserLists.includes('windows');
  const sessionsOn = chooserLists.includes('sessions');
  const { topics: hostTopics, listing, read: readHost, problem, last, live } = useHostReading(hostId ?? '');
  const outage = useOutage(titleSheet.open && hostId ? listingWait(hostId, state?.link ?? UP, null, live) : null);
  const dimmed = (kind: 'session' | 'topic' | 'tab', id = '') =>
    outage !== null && touches(outage, { hostId: hostId ?? '', kind, id });
  const pickerTopics = useMemo(
    () => (topicsOn ? topicSections(hostTopics) : { sections: [], notices: [] }),
    [topicsOn, hostTopics],
  );
  const refusal = pickerTopics.notices.find((notice) => notice.kind === 'refused');
  const refusalEvent = useFailureEvent(refusal?.kind === 'refused' ? refusal.message : null);
  const drawerOpen = titleSheet.open && titleSheet.via === 'drawer';
  const hostEntry = useHostEntry(hostId ?? '', entered, true);
  const moveFailure = useRaisedNotices('drawer-move');
  const moveRaise = moveFailure.raise;
  const handover = useRef<(() => void) | null>(null);
  const stopHandover = useCallback(() => {
    handover.current?.();
    handover.current = null;
  }, []);
  useFocusEffect(useCallback(() => () => {
    stopHandover();
    closeChooser();
  }, [closeChooser, stopHandover]));
  useFocusEffect(useCallback(() => () => {
    if (attach?.state().heldPick) attach.cancelPick();
  }, [attach]));
  const afterDismissal = useCallback((next: (token?: symbol) => void, switching = false, tappedAt = systemClock.now()) => {
    closeChooser();
    stopHandover();
    const token = switching ? sessionSwitch(holder).pick(tappedAt) : undefined;
    const timer = systemClock.after(SHEET_HANDOVER_MS, () => {
      handover.current = null;
      if (!token || sessionSwitch(holder).owns(token)) next(token);
    });
    handover.current = () => {
      systemClock.cancel(timer);
      if (token) sessionSwitch(holder).cancel(token);
    };
  }, [closeChooser, holder, stopHandover]);
  // The Title Sheet stays open while there is no link. Only a switch
  // that can run needs the sheet to leave before it starts.
  const [waiting, setWaiting] = useState<{ kind: 'session' | 'topic'; id: string } | null>(null);
  const whenLinked = useCallback((kind: 'session' | 'topic', id: string, next: () => void) => {
    move.current?.abort();
    hostEntry.cancel?.();
    if (waiting?.kind === kind && waiting.id === id) return;
    if (!attach || !waitingForLink(attach.state())) { next(); return; }
    const pick = beginPick(holder);
    move.current = pick;
    setWaiting({ kind, id });
    const clear = () => {
      if (move.current === pick) {
        move.current = null;
        setWaiting(null);
      }
    };
    pick.signal.addEventListener('abort', clear);
    void waitForLink(attach, pick.signal).then(() => {
      if (!pick.signal.aborted && holder.current() === attach && navigation.isFocused()) {
        clear();
        next();
      }
    }, (error) => {
      if (!pick.signal.aborted) setTitleSheet((previous) => previous.open ? { ...previous, error: actError(error) } : previous);
    }).finally(() => {
      clear();
      finishPick(holder, pick);
    });
  }, [attach, holder, navigation, waiting, hostEntry]);

  const openTopic = useCallback((row: TopicRow) => {
    // The Topic the user is in: nothing to open, and a restore would show its page again.
    if (row.seed.id === state?.topic?.id) {
      closeChooser();
      return;
    }
    // The sheet leaves before the Attach moves. A dismissal that runs while
    // the screen under it changes Session can stop before its end, and its
    // container then takes every touch on the screen.
    const session = state?.sessionName;
    const changesSession = row.seed.state === 'live' &&
      (row.seed.sessions.length !== 1 || row.seed.sessions[0].name !== session);
    const tappedAt = systemClock.now();
    const enter = () => afterDismissal((token) => {
      if (holder.current() === attach && navigation.isFocused()) {
        hostEntry.openTopic(row.seed, undefined, token);
      } else if (token) sessionSwitch(holder).cancel(token);
    }, !!attach && changesSession, tappedAt);
    if (row.seed.state === 'live') whenLinked('topic', row.seed.id, enter);
    else enter();
  }, [attach, closeChooser, afterDismissal, holder, hostEntry, navigation, whenLinked, state?.sessionName, state?.topic?.id]);

  const served = last?.received.snapshot ?? null;
  const topicWindows = last?.received.topicWindows === true;
  const onHost = useMemo(
    () => new Map<string, SessionOnHost>(served?.sessions.map((session) => [session.name, sessionOnHost(served, session)])),
    [served],
  );
  // A sheet opens once the Title Sheet has closed.
  const openSheet = useCallback((sheet: SessionSheet) => {
    afterDismissal(() => {
      if (navigation.isFocused()) router.push(sheet);
    });
  }, [afterDismissal, navigation, router]);
  const sessionMenu = useSessionActions(hostId ?? '', openSheet);
  const actOnSession = (name: string, action: string) => {
    const session = onHost.get(name)?.id;
    if (session !== undefined) sessionMenu.act({ id: session, name }, action as SessionAction);
  };
  /** The Session the Attach is on, with its menu in ⋯ Options, once the live Listing knows it. */
  const attachedName = state?.sessionName;
  const attachedSession = useMemo(() => {
    const session = attachedName === undefined ? undefined : onHost.get(attachedName);
    return attachedName === undefined || session === undefined || served === null
      ? null
      : { session: { id: session.id, name: attachedName }, menu: sessionOptionsMenu(session, sessionMenuCard(served, session.id)) };
  }, [onHost, attachedName, served]);
  const actOnWindow = (row: TitleWindowRow, action: WindowAction) => {
    if (!hostId) return;
    if (action === 'rename-window') openSheet({ pathname: '/rename', params: { hostId, kind: 'window', id: row.id, name: row.name } });
    else sessionMenu.confirm({ kind: 'close-window', window: row.id }, row.name);
  };
  /** A Session card with its menu, and its spinner while one of its Actions runs. A card's id is its Session's name. */
  const withActions = (card: PreviewCard): PreviewCard => {
    const session = onHost.get(card.id);
    if (session === undefined) return card;
    return {
      ...card,
      busy: card.busy || sessionMenu.writing(session.id),
      menu: sessionActions(session).map((action) => ({
        id: action, label: MENU_ITEM[action].label, systemImage: MENU_ITEM[action].icon, destructive: MENU_ITEM[action].destructive,
      })),
    };
  };

  /** The Session a switch is on its way to, whose row shows it is busy. */
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  /** The row picked in the Title Sheet, while its move runs, so that row shows a spinner. */
  const [picking, setPicking] = useState<(TitlePick & { from: 'sheet' | 'drawer' }) | null>(null);
  /**
   * Where the Sessions list comes from. The Attach's own list while it is up;
   * once it has stopped, it has no Connection to ask, so the Host is asked
   * the way the Host Screen asks it.
   */
  const sessionsFromHost = state?.typing.kind !== 'open' && state?.typing.kind !== 'waiting';
  const sessionCards = useMemo((): PreviewCard[] => {
    const fromHost = lastAnswer(listing);
    const known = sessionsFromHost ? fromHost ?? state?.sessions : state?.sessions ?? fromHost;
    const shown = known ?? served?.sessions.map(({ name, windows }) => ({ name, windowCount: windows?.length }));
    return (shown ?? []).map((session) => ({
      id: session.name,
      title: session.name,
      waiting: waiting?.kind === 'session' && waiting.id === session.name,
      detail: session.windowCount === undefined
        ? session.name
        : `${session.name} · ${session.windowCount} ${plural(session.windowCount, 'window')}`,
      current: !sessionsFromHost && session.name === state?.sessionName,
      busy: !sessionsFromHost && session.name === switchingTo,
      preview: state ? previewOf(state.previews, `${session.name}:`) : [],
    }));
  }, [state, sessionsFromHost, listing, switchingTo, served, waiting]);

  const topicView = state?.topic?.view;
  const topic = topicView ? lastTopic(topicView) : null;
  /** The Title Sheet's Retry: the Topic is followed again with a new subscription. */
  const rereadTopic = useCallback(() => { attach?.refreshTopic(); }, [attach]);
  // While this screen is focused it shows the Topic, in its Header and this
  // sheet, and the Attach follows the Topic's pushes.
  useFocusEffect(useCallback(() => attach?.showTopic(), [attach]));

  const sessionName = state?.sessionName;
  const tabsFailure = useRaisedNotices('browser-tabs');
  const tabsRaise = tabsFailure.raise;
  const [closed, setClosed] = useState<{ rows: readonly TabRow[]; before: readonly TabRow[]; title: string; undo: () => void } | null>(null);
  useEffect(() => { if (!titleSheet.open) setClosed(null); }, [titleSheet.open]);
  const { sync } = useLivePages();
  useEffect(() => sync.onRefusal((refused) => {
    if (refused.hostId === hostId) tabsRaise.fail({ title: refused.title, reason: refused.reason });
  }), [sync, hostId, tabsRaise]);
  const [windowTabs, setWindowTabs] = useState<{ revision: number; session: string | undefined; window: string; tabs: BrowserTab[] } | null>(null);
  const activeWindowId = state?.topology.activeWindow?.id;
  const titleRevision = titleSheet.open ? titleSheet.revision : null;
  const sheetRevision = titleSheet.open && titleSheet.via === 'sheet' ? titleSheet.revision : null;
  const tabEdits = tabEditsOf(hostId ?? '');
  const edits = useSyncExternalStore(tabEdits.subscribe, tabEdits.state);
  /** The Tabs that the Host Server pushed for each Window, the Topic's over the Listing's, with the phone's own edits on top. */
  const pushed = useMemo(() => tabsWithEdits(pushedTabsByWindow(served, topic), edits), [served, topic, edits]);
  const pushedActive = activeWindowId === undefined ? null : pushedWebTabs(pushed, activeWindowId);
  const needsRead = pushedActive === null;
  useEffect(() => {
    setWindowTabs(null);
    if (!windowsOn || !needsRead || sheetRevision === null || !hostId || !activeWindowId) return;
    let current = true;
    // A failed read says so, with Try again: the Tabs list stays empty meanwhile.
    const same = () => current && chooserRevision.current === sheetRevision && holder.current() === attach &&
      attach?.state().sessionName === sessionName && attach?.state().topology.activeWindow?.id === activeWindowId;
    void tabsRaise.attempt(async () => {
      const read = await readBrowserTabs(hostId, activeWindowId);
      if (!same()) return;
      tabsRaise.clear();
      setWindowTabs({ revision: sheetRevision, session: sessionName, window: activeWindowId, tabs: read.kind === 'listed' ? read.tabs : NO_TABS });
      if (read.kind === 'failed') throw new Error(read.error);
    }, (error) => ({ title: 'Could not read the Browser Tabs', reason: describeError(error) }));
    return () => { current = false; };
  }, [windowsOn, needsRead, sheetRevision, hostId, activeWindowId, sessionName, attach, holder, tabsRaise]);

  const titleRows = useMemo((): TitleRow[] => {
    if (!state) return [];
    if (state.topic) {
      return topic
        ? openTopicRows(topic, { session: state.sessionName, topology: state.topology }, topicWindows)
        : [{ kind: 'session', name: state.sessionName, current: true, windows: sessionTitleRows(state.topology) }];
    }
    return sessionTitleRows(state.topology);
  }, [state, topic, topicWindows]);

  const topicId = state?.topic?.id ?? null;
  /** The held Topic's card on the Board, for its menu at the top of ⋯ Options. */
  const topicCard = useMemo(() => (served === null || topicId === null ? null : topicMenuCard(served, topicId)), [served, topicId]);
  const owner = useMemo(() => (sessionName === undefined ? null : placeOwner(topicId, sessionName)), [topicId, sessionName]);
  const openPages = useOpenPages(hostId, owner);
  const readTabs = pushedActive ?? (windowTabs?.revision === titleRevision && windowTabs.session === sessionName && windowTabs.window === activeWindowId
    ? windowTabs.tabs
    : NO_TABS);

  const presentTitleSheet = useCallback((startAt?: 'tabs') => {
    if (!attach) return;
    stopHandover();
    beforeOpen?.();
    setTitleSheet({ open: true, via: 'sheet', revision: ++chooserRevision.current, startAt });
    attach.refreshTopology();
    if (sessionsOn) attach.capturePreviews((state?.sessions ?? []).map((session) => `${session.name}:`));
    if (topicsOn) void readHost();
  }, [attach, state, topicsOn, sessionsOn, readHost, beforeOpen, stopHandover]);

  /** The Header title's open: the sheet at its top. */
  const openTitleSheet = useCallback(() => presentTitleSheet(), [presentTitleSheet]);

  /**
   * The Windows list's Tabs. Each Window has the Tabs that the Host pushed, and
   * the Window on screen the Tabs the sheet read when it had none.
   */
  const tabs = useMemo(() => {
    const windows = titleWindows(titleRows);
    const known = new Map(windows.map((window) => [window.id, window.id === activeWindowId ? readTabs : pushedWebTabs(pushed, window.id)]));
    return sheetTabs(windows, known, openPages.phoneTabs, openPages.titles);
  }, [titleRows, pushed, activeWindowId, readTabs, openPages]);

  const openTab = useCallback(
    (tab: TabToOpen) => {
      say(`picked Tab ${tab.url}`);
      if (attach?.state().heldPick) attach.cancelPick();
      closeChooser();
      onOpenTab(tab);
    },
    [attach, onOpenTab, closeChooser],
  );

  const { busy: moving, start: startMove } = usePendingAction<void>('chooser-move', 'newest-wins');
  // The newest `choose`, for the Try again of a move that failed: it acts on the Attach of now.
  const latestChoose = useRef<Choose | null>(null);
  /**
   * Moves the Attach to `pick`. `then` runs in place of the move's own end
   * once the Attach is there: a Tab opened in the Window it went to. `from` is
   * where the pick came from. The Edge Drawer closes at a pick, so the header
   * says where the move goes, and a failure is an Event on the screen, since
   * no sheet is open to say it. Gives why the move could not start, or null.
   */
  const choose = useCallback<Choose>((pick, explicitTopic, then, from = 'sheet', earlyPick) => {
    if (!attach || !state) return 'No Session is open.';
    const switching = pick.session !== null && pick.session !== state.sessionName;
    if (moving() && !switching && !move.current) return 'Another move is still going.';
    const operation = beginPick(holder);
    const revision = chooserRevision.current;
    const current = () => !operation.signal.aborted && chooserRevision.current === revision && holder.current() === attach;
    setPicking({ ...pick, from });
    const transition = sessionSwitch(holder);
    move.current = switching ? operation : null;
    if (switching) {
      setSwitchingTo(pick.session);
      if (!earlyPick) transition.pick();
    }
    const token = switching ? transition.claim() : undefined;
    let confirmed = false;
    const clear = () => {
      if (token && !confirmed) transition.cancel(token);
      if (move.current === operation) move.current = null;
      setPicking(null);
      setSwitchingTo(null);
    };
    operation.signal.addEventListener('abort', clear);
    void startMove(local('attaching', async () => {
      try {
        // A pick from the Sessions list opens another Session at its Session
        // Place, as a Topic pick opens its Topic Place. The Session held now
        // has nothing to open.
        const restore = !explicitTopic && pick.session !== null && pick.session !== state.sessionName && hostId
          ? await deviceHostStore().placeFor(hostId, { kind: 'session', session: pick.session })
          : null;
        if (!current() || (token && !transition.owns(token))) return;
        if (pick.session !== null) {
          const sessionName = pick.session;
          await moveToPick(holder, operation.signal, async () => {
            if (switching && waitingForLink(attach.state())) await waitForLink(attach, operation.signal);
            if (!current() || (token && !transition.owns(token))) return;
            await attach.switchSession({ sessionName,
              topic: explicitTopic && state.topic ? { id: state.topic.id, seed: topic } : null, restore });
          });
        }
        if (!current() || attach.state().sessionName !== (pick.session ?? state.sessionName)) return;
        if (token && !transition.owns(token)) return;
        if (pick.window !== null) {
          const answer = await pickWindow(attach, pick.window, () => {
            if (holder.current() !== attach || !navigation.isFocused()) return;
            if (then) then();
            else onMoved?.(null);
          });
          if (answer === 'waits') {
            if (current()) closeChooser();
            return;
          }
        }
        if (!current()) return;
        if (token) {
          if (!transition.owns(token)) return;
          if (pick.window !== null && attach.state().topology.activeWindow?.id !== pick.window) {
            throw new Error('The active Window changed before the switch finished.');
          }
          transition.confirm(token, attach, pick.session!);
          confirmed = true;
        }
        if (then) {
          closeChooser();
          then();
          return;
        }
        // A Topic held now that lists the Session keeps it, and the Session Place does not apply.
        entered(attach.state().topic === null ? restore?.tab ?? null : null);
      } catch (error) {
        if (!current()) return;
        say(`a move to ${pick.session ?? state.sessionName} failed: ${describeError(error)}`);
        if (from === 'drawer') {
          // The same Session again, also when the pick named the one the Attach was on then.
          const target = { ...pick, session: pick.session ?? state.sessionName };
          const title = `Could not go to ${target.session}`;
          const again = () => {
            const why = latestChoose.current?.(target, explicitTopic, then, 'drawer');
            if (why) moveRaise.fail({ title, reason: why, tryAgain: again });
          };
          moveRaise.fail({ title, reason: describeError(error), tryAgain: again });
        }
        else if (current()) setTitleSheet((previous) => previous.open ? { ...previous, error: actError(error) } : previous);
      } finally {
        if (!operation.signal.aborted) clear();
        finishPick(holder, operation);
      }
    }), { placeholder: { kind: 'applied' } });
    return null;
  }, [attach, state, topic, holder, entered, closeChooser, hostId, moveRaise, moving, startMove, navigation, onMoved]);
  useEffect(() => { latestChoose.current = choose; }, [choose]);
  /**
   * A pick in the sheet. One of another Session lets the sheet leave before
   * the Attach moves, as a Topic does: a dismissal that runs while the screen
   * under it changes Session can stop before its end, and its container then
   * takes every touch. No sheet shows that move, so it goes on as a move from
   * the Edge Drawer does, and a failure is an Event on the screen.
   */
  const chooseFromSheet = useCallback((pick: TitlePick, explicitTopic: boolean) => {
    if (pick.session === null || pick.session === state?.sessionName) {
      choose(pick, explicitTopic);
      return;
    }
    const tappedAt = systemClock.now();
    whenLinked('session', pick.session, () => afterDismissal((token) => {
      if (holder.current() === attach && navigation.isFocused()) {
        if (!choose(pick, explicitTopic, undefined, 'drawer', token)) return;
      }
      if (token) sessionSwitch(holder).cancel(token);
    }, !!attach, tappedAt));
  }, [attach, choose, afterDismissal, holder, navigation, state?.sessionName, whenLinked]);
  const selectSession = useCallback((session: string) => {
    if (!sessionsFromHost) {
      chooseFromSheet({ session, window: null }, false);
      return;
    }
    // The Attach has stopped, so the pick is a new one.
    say(`choosing ${session} in place of a Session that has stopped`);
    hostEntry.openSession(session);
  }, [chooseFromSheet, sessionsFromHost, hostEntry]);

  const openSessionsOnly = useCallback(() => {
    stopHandover();
    beforeOpen?.();
    setTitleSheet({ open: true, via: 'sheet', revision: ++chooserRevision.current, sessionsOnly: true });
    void readHost();
  }, [readHost, beforeOpen, stopHandover]);
  const readingTopic = useRef(false);
  /**
   * Choose a Session, from a Session that has ended in `topicId`. A Topic
   * with no Session left opens Add a Session for it, as its card on the Host
   * Screen does, so the Session made there goes into the Topic. Any other
   * Topic, no Topic, or a failed read opens the Title Sheet with its Sessions only.
   */
  const chooseSession = useCallback((topicId: TopicId | null) => {
    if (!topicId || !hostId) { openSessionsOnly(); return; }
    if (readingTopic.current) return;
    readingTopic.current = true;
    void readTopic(hostId, topicId).then((read) => {
      readingTopic.current = false;
      if (read.kind !== 'shown' || read.topic.state !== 'empty') {
        if (read.kind === 'failed') say(`Choose a Session could not read the Topic: ${read.error}`);
        openSessionsOnly();
        return;
      }
      // Add a Session is the phone's Empty Topic page: opening it is the Mac's visit to that page.
      markTopicRead(hostId, topicId);
      const fromAttach = holder.current() ? { fromAttach: '1' } : {};
      router.push({ pathname: '/topic-add-session', params: { hostId, topicId, seed: topicSeedParam(read.topic), ...fromAttach } });
    });
  }, [hostId, holder, router, openSessionsOnly]);
  const pickTitleRow = useCallback((pick: TitlePick) => chooseFromSheet(pick, true), [chooseFromSheet]);

  const { write: retry, start: startRetry } = usePendingAction<void>('chooser-retry', 'one-at-a-time');
  const retrying = retry.kind === 'running';
  const [slowRetry, setSlowRetry] = useState(false);
  const tryHostAgain = useCallback(() => {
    void startRetry(local('attaching', async () => {
      setSlowRetry(false);
      const slow = systemClock.after(8000, () => setSlowRetry(true));
      try {
        const minimum = new Promise<void>((done) => systemClock.after(1000, done));
        if (attach && attach.state().link.kind !== 'up') attach.reconnect();
        rereadTopic();
        await Promise.allSettled([readHost(), minimum]);
      } finally {
        systemClock.cancel(slow);
      }
    }), { placeholder: { kind: 'applied' } });
  }, [attach, readHost, rereadTopic, startRetry]);
  const notice = titleSheet.open && titleSheet.via === 'sheet'
    ? titleSheetNotice({ actionError: titleSheet.error, problem, hostName: attach?.hostName ?? 'the Host', topic: topicView })
    : null;

  // The sheet owns the action while it is open. The screen takes over after dismissal.
  const linkLost = state != null && state.link.kind !== 'up';
  const raised = [...hostEntry.notices, ...sessionMenu.notices, ...moveFailure.notices, ...(linkLost ? [] : tabsFailure.notices)];
  const [toSheet, toScreen] = titleSheet.open && titleSheet.via === 'sheet' ? [raised, []] : [[], raised];
  const edit = outage?.cause.kind === 'sign-in' || outage?.cause.kind === 'tmux';
  const editHost = () => afterDismissal(() => {
    if (navigation.isFocused() && hostId) router.push({ pathname: '/host-form', params: { id: hostId } });
  });
  const linkWait: InlineNotice | null = retrying
    ? { kind: 'busy', key: 'retry', text: slowRetry ? 'Still trying…' : 'Trying now…', since: 0 }
    : outage && attach ? outageNotice(outage, attach.hostName, [
        edit ? { id: 'edit-host', label: 'Edit Host', onPress: editHost }
          : { id: 'try-now', label: 'Try now', onPress: tryHostAgain },
      ]) : null;
  const sheetNotices = sheetMessages(...toSheet, titleSheetScreenNotice(notice, {
    retrying,
    onRetryHost: tryHostAgain,
    onRetryTopic: rereadTopic,
    onClose: () => setTitleSheet((previous) => previous.open ? { ...previous, error: undefined } : previous),
  }));
  const topicNotices = sheetMessages(...pickerTopics.notices.map((each) => each === refusal && refusalEvent.closed ? null : hostScreenNotice(each, {
    retrying: listing.phase === 'reading',
    onRetry: () => void readHost(),
    closing: { at: refusalEvent.at, onClose: refusalEvent.close },
    now: systemClock.now(),
  })));

  const sheet: TitleSheetProps = {
    isPresented: titleSheet.open && titleSheet.via === 'sheet',
    startAt: titleSheet.open ? titleSheet.startAt : undefined,
    onDismiss: closeChooser,
    lists: titleSheet.open && titleSheet.sessionsOnly ? SESSIONS_ONLY : chooserLists,
    rows: titleRows,
    topic,
    loading: titleSheet.open && topicView?.kind === 'loading',
    status: linkWait,
    notices: sheetNotices,
    dimSessions: dimmed('session'),
    dimTab: (row) => dimmed('tab', row.tab?.id ?? row.key),
    sessions: {
      cards: sessionCards.map(withActions),
      loading: sessionsFromHost ? listing.phase === 'reading' : state?.sessions == null,
      onSelect: selectSession,
      onAction: actOnSession,
    },
    topics: topicsOn ? {
      dimmed: dimmed('topic'),
      sections: pickerTopics.sections, notices: topicNotices, palette: chrome, onOpenTopic: openTopic,
      isBusy: (id) => hostEntry.busyCard === id,
      waitingTopic: waiting?.kind === 'topic' ? waiting.id : undefined,
    } : undefined,
    onPick: pickTitleRow,
    onWindowAction: served === null ? undefined : actOnWindow,
    isRowBusy: (pick) =>
      (picking !== null && picking.session === pick.session && picking.window === pick.window) ||
      (pick.window !== null && sessionMenu.writing(pick.window)),
    tabs,
    onOpenTab: useCallback((row: TabRow) => openTab(openRow(row)), [openTab]),
    onCloseTabs: useCallback((rows: readonly TabRow[]) => {
      if (hostId === undefined) return;
      say(`closing ${rows.length === 1 ? `Tab ${rows[0]!.phone?.url ?? rows[0]!.tab?.url}` : `${rows.length} Tabs`}`);
      const undo = sync.close(hostId, rows.map(({ window, tab, phone, title }) => ({ window, id: tab?.id ?? null, phone, title })));
      setClosed(undo ? { rows, before: tabs, title: `Closed ${tabsNamed(rows)}`, undo: () => {
        setClosed(null);
        undo();
      } } : null);
    }, [hostId, sync, tabs]),
    closed: closed ?? undefined,
    waiting: edits.waiting === 0 ? null : `${edits.waiting} ${plural(edits.waiting, 'change')} ${edits.waiting === 1 ? 'waits' : 'wait'} for ${attach?.hostName ?? 'the Host'}`,
  };

  const drawerRows = useEdgeDrawerRows({ open: drawerOpen, state, topic, titleRows, onScreen, openPages, pushed });
  /**
   * Closes the Edge Drawer at a pick and keeps the pick's revision, so the
   * move goes on: the drawer is a quick switch, and an open drawer would
   * cover the Grip until the move ends. A move that fails says so in the
   * log only.
   */
  const leaveDrawer = useCallback(() => setTitleSheet((previous) => (previous.open && previous.via === 'drawer' ? { open: false } : previous)), []);
  const openDrawer = useCallback(() => {
    if (!attach) return;
    stopHandover();
    beforeOpen?.();
    setTitleSheet({ open: true, via: 'drawer', revision: ++chooserRevision.current });
    attach.refreshTopology();
    attach.refreshSessions();
    void readHost();
  }, [attach, beforeOpen, readHost, stopHandover]);
  /** A pick in the Edge Drawer: what the same pick in the Title Sheet does. */
  const pickDestination = useCallback((row: DestinationRow) => {
    say(`picked ${row.key} in the Edge Drawer`);
    switch (row.kind) {
      case 'session':
        leaveDrawer();
        choose({ session: row.name, window: null }, true, undefined, 'drawer');
        return;
      case 'window':
        leaveDrawer();
        choose({ session: row.session, window: row.window.id }, true, undefined, 'drawer');
        return;
      case 'pane': {
        closeChooser();
        const answer = attach?.selectPane(row.pane.id, () => {
          if (holder.current() === attach && navigation.isFocused()) onMoved?.(null);
        });
        if (answer === 'now' || answer === 'nothing') onMoved?.(null);
        return;
      }
      case 'tab':
        // A Phone Tab belongs to the Place of its own Window: the Attach goes there first.
        if (row.window.current) {
          openTab(openRow(row.tab));
          return;
        }
        leaveDrawer();
        choose({ session: row.session, window: row.window.id }, true, () => onOpenTab(openRow(row.tab)), 'drawer');
        return;
      case 'other':
        openTab(openRow(row.tab));
        return;
      case 'all-tabs':
        // The drawer is no sheet, so the Title Sheet takes its place with no handover.
        presentTitleSheet('tabs');
        return;
      case 'topic':
        closeChooser();
        return;
    }
  }, [choose, closeChooser, leaveDrawer, attach, onMoved, openTab, onOpenTab, presentTitleSheet, holder, navigation]);

  /** A Topic picked in the sheet is on its way: the Attach can already be in it. */
  const openingTopic = hostEntry.busyCard !== null;
  /** Where a move from the Edge Drawer goes, as tmux names it, such as `work:2`, while it runs. */
  const going = picking?.from === 'drawer'
    ? `${picking.session ?? state?.sessionName ?? ''}${picking.window === null ? '' : `:${state?.topology.windows.find((window) => window.id === picking.window)?.index ?? picking.window}`}`
    : null;
  const pick = state?.heldPick;
  const failure = state?.pickFailure;
  const pickNotice = useMemo((): InlineNotice | undefined => {
    if (attach && pick) {
      return { kind: 'pick', key: pick.target.id, text: pick.label, since: pick.since, cancel: attach.cancelPick };
    }
    return failure ? { kind: 'pick-failed', key: 'pick', ...failure } : undefined;
  }, [attach, pick, failure]);
  return {
    going, pushed, topicWindows, pickNotice,
    notices: toScreen,
    sheet, openTitleSheet, chooseSession, closeChooser, topic, topicCard, rereadTopic, openingTopic,
    attachedSession, actOnAttachedSession: sessionMenu.act,
    drawer: {
      open: drawerOpen,
      rows: drawerRows,
      error: titleSheet.open && titleSheet.via === 'drawer' ? titleSheet.error?.message : undefined,
      busy: switchingTo !== null || openingTopic,
      onPick: pickDestination,
      onDismiss: closeChooser,
    },
    openDrawer,
  };
}

/** How long a sheet takes to leave, so the next one can be presented. */
const SHEET_HANDOVER_MS = 450;
const NO_TABS: BrowserTab[] = [];
const SESSIONS_ONLY: ChooserLists = ['sessions'];

function previewOf(previews: Map<string, string[]>, target: string): string[] {
  return trimPreview(previews.get(target) ?? [], PREVIEW_LINES, PREVIEW_COLUMNS);
}

/** How many captured lines a preview box can show before it is just noise. */
const PREVIEW_LINES = 14;
const PREVIEW_COLUMNS = 46;

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}
