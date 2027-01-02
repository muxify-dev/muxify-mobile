import { TerminalResultSheet, useTerminalResult } from '@/components/terminal-result';
import { HostKeyQuestion } from '@/components/host-key-question';
import { useReopenHere } from '@/hooks/use-host-entry';
import { PageStatusTitle } from '@/components/page-status-title';
import { LoadingPass, PaneLoading, usePaneLoading } from '@/components/pane-loading';
import { sessionSwitch } from '@/tmux/session-switch';
import { TerminalView, type TerminalKeyboard, type TerminalPasteEvent, type TerminalViewRef } from 'expo-libghostty';
import { File } from 'expo-file-system';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useFocusEffect, useIsFocused, useLocalSearchParams, useNavigation, useRouter, type NativeStackNavigationProp } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Linking, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewInstance } from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import Animated, { SlideInDown, SlideInRight, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { StatusBar } from 'expo-status-bar';
import type { SFSymbol } from 'sf-symbols-typescript';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ApprovalBar, heldApproval } from '@/components/approval-bar';
import { NoticeLayer } from '@/components/notice-layer';
import { TrackpadScroll, TrackpadSwipe } from '@/components/trackpad-scroll';
import type { TrackpadTarget } from '@/lib/trackpad-gesture';
import { ConnectionScreen } from '@/components/connection-screen';
import { KeyRow, KEY_ROW_HEIGHT } from '@/components/key-row';
import { useKeyboard } from '@/hooks/use-keyboard';
import { heldKeysNotice, inputNoticeCopy, shownInputNotice } from '@/lib/input-notice-copy';
import type { ScreenRect } from '@/lib/terminal-clearance';
import { EdgeDrawer, useEdgeSwitcher } from '@/components/edge-drawer';
import { ON_PANE } from '@/domain/destinations';
import { ChatView, useChatNotices } from '@/components/chat-view';
import { headerSessionName } from '@/domain/topic-windows';
import type { AgentStart } from '@/chat/agent-start';
import type { EntryThread } from '@/chat/conversation';
import { threadRoute } from '@/navigation/chat-thread-route';
import { EdgeGrip } from '@/components/edge-grip';
import { LayoutMap, type LayoutMapPresentation } from '@/components/layout-map';
import { OptionsSheet } from '@/components/options-sheet';
import { busy } from '@/composer/composer';
import { ComposerPanel } from '@/composer/composer-panel';
import { voiceTyping } from '@/voice/device-voice';
import type { ComposerInputRef } from '@/composer/native-input';
import { stageFile } from '@/composer/staging';
import { PickerSheet, type PreviewCard, type SheetAction } from '@/components/picker-sheet';
import {
  TerminalHeader,
  type HeaderTitle,
  type OptionsItem,
} from '@/components/terminal-header';
import { MakingLayer } from '@/components/making-layer';
import { PlaceholderPane } from '@/components/placeholder-pane';
import { ThemedText } from '@/components/themed-text';
import { TitleSheet } from '@/components/title-sheet';
import { CHAT_COLOURS, type TerminalPalette } from '@/constants/app-theme';
import type { NamedKey } from '@/constants/row-keys';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { coverOf } from '@/domain/cover';
import { takesKeys } from '@/domain/typing';
import { useTerminalStatus } from '@/hooks/use-terminal-status';
import { noticesOf, troubleNotice } from '@/domain/screen-notice';
import { DEFAULT_INTENT, intentFromComposer, keyboardPlan, openIntent, keyboardHandOver, surfaceKeyboard, type KeyboardTarget } from '@/domain/keyboard';
import { useCardWrites } from '@/hooks/use-card-writes';
import { usePaneSwipe, type PaneSwipe } from '@/hooks/use-pane-swipe';
import { usePaneSwitchFlash } from '@/hooks/use-pane-switch-flash';
import { usePaneView } from '@/hooks/use-pane-view';
import { usePendingMessages } from '@/hooks/use-pending-messages';
import { useSendOff } from '@/hooks/use-send-off';
import { useLeftWriteNotices } from '@/hooks/left-writes';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { pasteInto, PLACEHOLDER_SLIDE_MS, useTerminalActions, type Making } from '@/hooks/use-terminal-actions';
import { useStop } from '@/hooks/use-stop';
import { fontSizeInForce } from '@/settings/settings';
import { useSettings } from '@/settings/settings-context';
import { useHostName } from '@/hooks/use-host-name';
import { useTitleSheet } from '@/hooks/use-title-sheet';
import { cardKey } from '@/topics/board-card';
import { cardMenu, endsSomething, type CardMenuItem } from '@/topics/card-menu';
import { MENU_ITEM } from '@/topics/session-action';
import { TOPIC_ACTION_ICON, TOPIC_ACTION_LABEL, type CardAction } from '@/topics/topic-action';
import { fieldsParam } from '@/topics/topic-edit';
import { phoneTabRoute, placeTabRoute } from '@/browser/place-tab-route';
import { copyLink, runLinkAction } from '@/browser/link-actions';
import { linkOpen } from '@/browser/link-rule';
import type { LinkAction } from '@/chat/chat-list-contract';
import type { TabToOpen } from '@/domain/window-pages';
import {
  topicSeedParam,
} from '@/topics/topic-detail';
import { useCoverAction, useGoHome } from '@/hooks/use-cover-action';
import { useLaunchDeadline, useRouteSession, type RouteSession } from '@/hooks/use-route-session';
import type { PlaceTab } from '@/storage/records';
import { base64ToBytes, bytesToBase64 } from '@/lib/base64';
import { describeError } from '@/lib/describe-error';
import { directoryName } from '@/lib/paths';
import { coast, createVelocityTracker, isFlick } from '@/lib/inertia';
import { panAxis, swipeOf, type PanAxis } from '@/lib/pan-axis';
import { useBackSwipe } from '@/navigation/use-back-swipe';
import {
  anyArmed,
  commandChord,
  NO_MODIFIERS,
  typedKeys,
  type Modifier,
  type Modifiers,
} from '@/lib/modifier-keys';
import { NO_GRIP_ACTIONS, type GripActionRuns } from '@/lib/grip-actions';
import { chatViewOption } from '@/lib/chat-view-option';
import { useApprovalAnswers } from '@/chat/answer';
import { chatViewChoices } from '@/chat/chat-view-choice';
import { optionRun } from '@/lib/options-table';
import { DEFAULT_QUICK_ACTIONS, quickActionLabel, type QuickAction, type QuickActionSlots } from '@/lib/quick-actions';
import { runQuickAction } from '@/keyboard/run-quick-action';
import { performChord, useScreenKeyboardShortcuts, type KeyboardHandlers } from '@/keyboard/key-commands';
import { toShellInput, toTypedParts, withoutTerminalReplies } from '@/lib/terminal-input';
import { BUSY, type Paste } from '@/tmux/attach';
import type { OverlaySurface, ScreenOverlay } from '@/tmux/screen-keeper';
import { useAttachHolder, useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import { cellOf, overlayTop, paneBoxes, placeholderBox, windowSlide, clippedRowHeight, type Extent, type PaneBox } from '@/tmux/pane-layout';
import { readSurfaceRows, surfaceSized } from '@/tmux/native-control';
import type { PaneSurface, PaneView, SurfacePoint } from '@/tmux/pane-view';
import { paneTopologyFrames } from '@/tmux/pane-topology';
import type { Grid, Pane } from '@/tmux/tmux-client';
import * as Haptics from 'expo-haptics';
import { systemClock, type Timer } from '@/lib/clock';
import { pressTraceLine, type PressOutcome } from '@/lib/long-press-trace';

/**
 * The screen's own voice in the Log.
 *
 * What it says is what the Attach cannot know: which Surfaces are on screen
 * and where, what the Options menu, the Key Row and the sheets were asked for
 * and whether there was a Pane to ask it of, when the keyboard moved. A Pane
 * that went blank is described from both sides — the Attach's line says what
 * it was told, and this one says what was drawn.
 */
const say = speakingAs(deviceLog(), 'screen');

/** Puts where a long press ended in the Log, unless the touch was too short to be one. */
function tracePress(paneId: string, source: 'mouse layer' | 'Surface', outcome: PressOutcome, heldMs?: number): void {
  const line = pressTraceLine(source, outcome, heldMs);
  if (line !== null) say(`${paneId}: ${line}`);
}

/**
 * How much Scrollback a finger moves, against how far it travels.
 *
 * One would be the content keeping pace with the finger, as a scroll view does.
 * A terminal is not a scroll view: there is nothing to take hold of and no
 * inertia to carry it on, and a screenful of lines is a short distance to cross
 * a long history with. Two is the finger moving a screen and the Scrollback
 * moving two.
 */
const SCROLL_SPEED = 2;
/** The wait before an overlay asks again whether its terminal has its size. */
const SIZE_RETRY_MS = 50;

/** One Pane on screen: which Pane, where it goes, and how tall it is in cells. */
type PaneSlot = {
  pane: Pane;
  box: PaneBox;
  /** The Pane's height in cells, which its Scrollback captures are cut to. */
  rows: number;
  /**
   * Whether this Surface covers the whole Window.
   *
   * True for the single-Pane and zoomed cases, and only then is the grid it
   * reports the Window's grid — which is what the Client is sized from.
   */
  fillsWindow: boolean;
  /**
   * The Pane's part in a Pane Swipe: it moves with the finger, it waits off
   * the screen for the Pane before it to leave, or it stays where it is.
   */
  swipe: 'moves' | 'waits' | 'still';
};

type PickerState = { open: false } | { open: true; error?: string };

/**
 * One Session, on screen.
 *
 * A view over the Attach the app is holding, and nothing more. It subscribes
 * on mount and unsubscribes on unmount and starts and stops nothing: the
 * Connection, the Client's size, the Topology and each Pane's readiness all
 * belong to modules that outlive this screen. What is left here is layout,
 * gestures and chrome — which is the whole of what this file is for.
 *
 * If it arrives with nothing attached, or with a Session other than the one
 * the route names, it asks the root to open one. That is the only thing it
 * ever asks of an Attach's life.
 */
// The React Compiler skips this component, for its react-hooks suppression,
// so the refs it writes during render are not memoized. Until the Title Sheet
// moved to useTitleSheet, the linter's compiler stopped at a `finally` in it
// and checked nothing in this component; these rules are the ones it then
// found.
/* eslint-disable react-hooks/refs, react-hooks/set-state-in-effect, react-hooks/preserve-manual-memoization */

export default function TerminalScreen() {
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  /** The Session from an external link or a cold start's Last Place. */
  const routeSession = useLocalSearchParams<RouteSession>();
  const insets = useSafeAreaInsets();
  const { settings, terminal, ansi, appearance, palette: chrome, sheetPalette, saveNotice } = useSettings();

  const holder = useAttachHolder();
  const move = sessionSwitch(holder);
  const transition = useSyncExternalStore(move.subscribe, move.snapshot);
  const moving = transition.phase !== 'idle';
  const dim = transition.phase === 'dim';
  const loading = transition.phase === 'loading';
  const animation = usePaneLoading(transition.token ?? false);
  useEffect(() => {
    say('Session switch picture ' + transition.phase);
  }, [transition.phase]);
  const attach = useCurrentAttach();
  const state = useAttachState(attach);
  const hostId = attach?.hostId ?? routeSession.hostId;
  const opening = useRouteSession(routeSession, 'terminal', say);
  const { missing, lookup } = opening;

  const goHome = useGoHome(hostId);
  const launching = useLaunchDeadline(routeSession.launchUntil, !!state?.paintedOnce, hostId, opening);
  // The Events and Notes that this screen's own actions raise: a paste, a split, a copy.
  const { raise, notices: raisedNotices } = useRaisedNotices('terminal-action');
  const { disconnect, runVerb, pastePath, making } = useTerminalActions({ attach, holder, goHome, raise });
  // The ends of writes whose sheet you closed (D2 B).
  const leftWrites = useLeftWriteNotices();

  useLayoutEffect(() => {
    if (!hostId) return;
    const ensureParents = () => {
      if (!navigation.isFocused()) return;
      const stack = navigation.getState();
      if (!stack || stack.routes[stack.index]?.name !== 'terminal') return;
      if (stack.index === 1 && stack.routes[0]?.name === 'index') return;
      const home = stack.routes.find((route) => route.name === 'index') ?? { name: 'index' };
      const routes: { key?: string; name: string; params?: object }[] = [home, stack.routes[stack.index]];
      say('restoring Home under the Terminal');
      navigation.reset({ index: 1, routes });
    };
    const stop = navigation.addListener('state', ensureParents);
    ensureParents();
    return stop;
  }, [hostId, navigation]);

  /** The Surface area's size in points, which every Pane is placed inside. */
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  /** The Chat View runs under the bar, as far up as it is high (ADR 0097). */
  const barHeight = useHeaderHeight();
  const [paneGrids, setPaneGrids] = useState<ReadonlyMap<string, Grid>>(new Map());
  /** Scroll distance not yet worth a notch of the wheel. */
  const carriedLines = useRef(0);
  const keyboard = useKeyboard();
  const rootView = useRef<ViewInstance>(null);
  const [rootBounds, setRootBounds] = useState<ScreenRect>({ x: 0, y: 0, width: 0, height: 0 });
  const [composerOpen, setComposerOpen] = useState(false);
  /** Whether the user wants the keyboard in the Composer that Options opened. It has no Intent: the Attach's is the Pane's. */
  const [optionsKeyboardUp, setOptionsKeyboardUp] = useState(true);
  /** Counts the times that a part of the screen asked the keyboard rule again with the same Intent. */
  const [keyboardAsked, setKeyboardAsked] = useState(0);
  const askKeyboardAgain = useCallback(() => setKeyboardAsked((count) => count + 1), []);
  const composerInput = useRef<ComposerInputRef | null>(null);
  /**
   * The sticky modifiers the Key Row is holding down.
   *
   * A phone keyboard cannot hold a key while another is pressed, so ctrl is
   * armed by a tap and spent on whatever comes next — from the row or from the
   * system keyboard. See modifier-keys.
   */
  const [armed, setArmed] = useState<Modifiers>(NO_MODIFIERS);
  /**
   * The same, for a key to read and spend at once. What ghostty writes for a
   * pressed key comes back as input, and can come before the next render. It
   * must find nothing armed, or the modifiers would go with it a second time.
   */
  const armedRef = useRef<Modifiers>(NO_MODIFIERS);
  const [picker, setPicker] = useState<PickerState>({ open: false });
  const closePicker = useCallback(() => setPicker({ open: false }), []);
  /**
   * A page picked in the Title Sheet: its Phone Tab in the Web View. The Attach
   * stays up. The page takes this screen's place, so Back from it goes to
   * Home, as Back from here does, and the Place keeps the page.
   */
  const showTab = useCallback(({ tab, url, window, title, at }: TabToOpen) => {
    router.replace(phoneTabRoute(url, window, { tab, at, title }));
  }, [router]);
  /** A Topic or Session opened from the Title Sheet whose Place has a Tab: its page, in this screen's place. */
  const moved = useCallback((tab: PlaceTab | null) => {
    if (tab) router.replace(placeTabRoute(tab));
  }, [router]);
  const chooser = useTitleSheet({ attach, state, hostId, onOpenTab: showTab, onMoved: moved, beforeOpen: closePicker,
    onScreen: ON_PANE });
  const { closeChooser, openTitleSheet, chooseSession, topic } = chooser;
  const switcher = useEdgeSwitcher(chooser.drawer, chooser.openDrawer);
  /** The Grip's Fan is open under a held finger. */
  const [fanOpen, setFanOpen] = useState(false);
  /** The Options sheet, which the Grip's Options action opens: the ⋯ menu cannot be opened from code. */
  const [optionsOpen, setOptionsOpen] = useState(false);
  /** The trial of the Edge Drawer as the way to a Pane: see Settings.hidePanesPicker. */
  const hidePanesPicker = settings.hidePanesPicker;
  useFocusEffect(useCallback(() => closePicker, [closePicker]));

  const fontSize = fontSizeInForce(settings.fontSize);

  const topology = state?.topology;
  const visibleGrid = state?.grid ?? null;
  const activePaneId = topology?.activePane?.id ?? '';
  const layoutMap: LayoutMapPresentation = hidePanesPicker ? 'flash' : 'kept';
  const switchFlashed = usePaneSwitchFlash(activePaneId, topology?.panes.length ?? 0, state?.arrived ?? false);
  /** Whether keys reach the active Pane. Every control that sends keys reads this. */
  const open = state !== undefined && state !== null && takesKeys(state.typing);
  const linkUp = state?.typing.kind === 'open';
  /** The same, where the Surface's input callback can read it without rebuilding. */
  const typingOpen = useRef(false);
  typingOpen.current = open;

  /**
   * How big one cell is, as the Surface that drew it says.
   *
   * Two things need it and both need it badly. Turning a touch into a cell by
   * dividing the Pane by its grid is out by however much of the Pane the grid
   * does not fill, and that error is a whole row by the bottom of the screen —
   * where a terminal application puts its buttons. And how far to slide the
   * Window under the keyboard is a question about rows, which nothing can
   * answer in points without it. Every Surface has the same font, so one
   * reading serves them all.
   */
  const [cellSize, setCellSize] = useState<Extent | null>(null);
  const reportCell = useCallback((cell: Extent) => {
    setCellSize((was) => {
      if (was && was.width === cell.width && was.height === cell.height) return was;
      say(`cell ${cell.width.toFixed(2)}x${cell.height.toFixed(2)} points`);
      return cell;
    });
  }, []);
  // The cell a split is sized from, as the font gives it now.
  useEffect(() => {
    if (cellSize) attach?.cellReported(cellSize);
  }, [attach, cellSize]);

  const [selectionArea, setSelectionArea] = useState<Extent | null>(null);
  const selecting = selectionArea !== null;
  const screenFocused = useIsFocused();
  /**
   * The active Pane's view: the Chat View where an Agent runs in it (and the
   * user has not chosen the Terminal View), else the Terminal View.
   */
  // Every Agent's Pane offers the Chat View. The setting says only which view it opens in.
  const paneView = usePaneView(hostId, activePaneId || null, screenFocused, settings.openInChatView ? 'chat' : 'terminal',
    topic?.agentPanes.includes(activePaneId) ?? false);
  const { chatShown } = paneView;
  // While the view is undecided no Surface shows, so a Pane that opens in the Chat View never flashes its terminal first.
  const painted = paneView.undecided ? NOTHING_PAINTED : state?.painted ?? NOTHING_PAINTED;
  /** Whether the active Pane's Surface may hold the keyboard: keys reach it and it shows something. */
  const canType = !moving && open && painted.has(activePaneId);
  useLayoutEffect(() => {
    if (screenFocused && transition.confirmed) move.progress(attach, chatShown);
  }, [screenFocused, transition, move, attach, state, chatShown]);
  // A Session was just opened: what the first answer of the active Pane's feed says the user does there is what the keyboard follows.
  const settledIntent = openIntent(paneView.feed, paneView.late);
  const keyboardIntent = state?.keyboard;
  useEffect(() => {
    if (open && keyboardIntent === 'onOpen' && settledIntent !== null) attach?.settleOpen(settledIntent);
  }, [attach, open, keyboardIntent, settledIntent]);
  useEffect(() => {
    if (activePaneId === '') return;
    say(paneView.undecided ? `pane ${activePaneId}: the view waits for the feed` : `pane ${activePaneId}: the view is ${paneView.view ?? 'terminal, no Agent'}`);
  }, [activePaneId, paneView.undecided, paneView.view]);
  /** The Composer shows: opened from Options, or docked under the Chat View, where it is always there. */
  const composerShown = composerOpen || chatShown;
  const sheetOpen = picker.open || chooser.sheet.isPresented || optionsOpen;
  // An Approval card's answer sheet is input too: a physical key types the answer there, never into the Composer.
  const [answerSheets, setAnswerSheets] = useState(0);
  const onAnswerSheet = useCallback((open: boolean) => setAnswerSheets((count) => count + (open ? 1 : -1)), []);
  /** The Edge Drawer and the Grip's Fan are input too: their open, and the finger that holds the Grip, own the touches. */
  const otherInput = selecting || sheetOpen || answerSheets > 0 || chooser.drawer.open || fanOpen || !screenFocused;
  /** Input is not the active Pane's: the Composer, the Chat View or any other input has it. */
  const inputElsewhere = composerOpen || otherInput || chatShown;
  /**
   * Every keyboard decision of this screen, made once from what iOS says, what
   * the user wants and what is open here. Nothing below decides one itself.
   */
  const inputElsewherePlan = (composerOpen && !chatShown) || otherInput;
  const plan = keyboardPlan(keyboard, state?.keyboard ?? DEFAULT_INTENT, {
    activePaneId: activePaneId === '' ? null : activePaneId,
    typingOpen: open || moving,
    // The Composer that Options opens; the docked one is the Chat View's own.
    inputElsewhere: inputElsewherePlan,
    chatShown,
    rootBounds,
    safeBottom: insets.bottom,
    keyRowHeight: KEY_ROW_HEIGHT,
  });
  armedRef.current = plan.keyRow ? armed : NO_MODIFIERS;
  /** For the docked Composer's keyboard events, which come after a render: whether something else has input now. */
  const inputElsewhereRef = useRef(inputElsewherePlan);
  inputElsewhereRef.current = inputElsewherePlan;
  useLayoutEffect(() => {
    if (!plan.keyRow) setArmed(NO_MODIFIERS);
    say(`Key Row ${plan.keyRow ? 'shown' : 'hidden'}`);
  }, [plan.keyRow]);
  // A handle of a Selection can sit at column 1, where the back swipe starts.
  useBackSwipe(selecting ? 'off' : 'edge');
  /** The mouse layer's long press is still down. See MouseLayer. */
  const [mousePressHeld, setMousePressHeld] = useState(false);
  const windowArea = useMemo(
    (): Extent => selectionArea ?? {
      width: containerSize.width,
      height: plan.keyboardShown && state?.alternate && !composerShown
        ? containerSize.height
        : plan.windowHeight || containerSize.height,
    },
    [containerSize, plan.windowHeight, plan.keyboardShown, state?.alternate, composerShown, selectionArea],
  );

  /**
   * How far up the Window is slid so the row in sight clears the keys.
   *
   * The row is the active Pane's, and a Pane in a split does not start at
   * the Window's top — so its row is offset by where the Layout puts it. A
   * zoomed Pane is drawn at the top whatever the Layout says its place is,
   * because the Layout describes the arrangement zoom is hiding.
   */
  const spansWindow =
    (topology?.activeWindow?.zoomed ?? true) || (topology?.panes.length ?? 0) <= 1;

  /** The frozen Pane's view. The view and not its id: the Pane can go first. */
  const frozenView = useRef<PaneView | null>(null);
  const rowInSight =
    state?.rowInSight == null
      ? null
      : state.rowInSight + (spansWindow ? 0 : (topology?.activePane?.top ?? 0));
  const liveSlide = windowSlide(containerSize.height, windowArea.height, cellSize, rowInSight);
  /**
   * The slide from before the Selection. The Selection Layer takes the
   * keyboard down, and a Window that slid back then would move the text
   * from under the finger that pressed it.
   */
  const heldSlide = useRef(0);
  if (!selecting) heldSlide.current = liveSlide;
  const slide = heldSlide.current;
  const overlaySlide = state?.overlay?.shown ? -overlayTop(containerSize.height, cellSize, state.overlay) : slide;
  const clippedRow = clippedRowHeight(overlaySlide, cellSize);

  // Told from here rather than from the layout event, because the Window's
  // area is not the container's: it is what the Panes are laid out in, and it
  // is what a Client's size is worked out from.
  useEffect(() => {
    if (windowArea.width > 0 && windowArea.height > 0) attach?.containerLaidOut(windowArea);
  }, [attach, windowArea]);

  const switchView = useCallback(() => {
    say(`view: ${paneView.view === 'chat' ? 'Terminal View' : 'Chat View'}`);
    paneView.switchView();
  }, [paneView]);
  const chooseView = useCallback((next: 'chat' | 'terminal') => {
    say(`view: ${next === 'chat' ? 'Chat View' : 'Terminal View'}`);
    paneView.choose(next);
  }, [paneView]);

  /**
   * The Pane follows the finger only where it is the one Pane on screen and
   * there is another to go to. See usePaneSwipe.
   */
  const swipe = usePaneSwipe({
    attach,
    panes: topology?.panes ?? [],
    activePaneId,
    // The Chat View fills the area as a zoomed Pane does, so it follows the finger in a split Window too.
    follows: (spansWindow || chatShown) && (topology?.panes.length ?? 0) > 1,
    makeAhead: state?.makeAhead ?? false,
    width: windowArea.width,
    // The Surface refuses the pan itself. This is for the other Panes of a
    // split, which are not under the Selection Layer.
    frozen: () => frozenView.current !== null,
  });
  // A Placeholder that slides in covers the old Pane, so that one stays until it is covered, also when tmux was faster.
  const slidOverPaneId = making.find((row) => row.slidesOver !== null)?.slidesOver ?? null;
  const leavingPaneId = swipe.leaving ?? slidOverPaneId;

  /**
   * Which Panes are on screen, and where.
   *
   * Zoomed — or with nothing to split — that is one Surface filling the
   * Window's area, which is the shape this app has had all along. Otherwise it
   * is every Pane at the rectangle the Layout gives it, on one cell metric. See
   * paneBoxes, and ADR 0006 for why this is possible at all. All of them sit
   * `slide` points higher than the area they are laid out in, which is how the
   * keyboard is kept off the row being typed on.
   *
   * A Pane Swipe has two for a moment: the Pane it is leaving, until that is
   * off the screen, and the active one behind it. While a Placeholder slides in
   * there is only the Pane it covers: to mount the new Surface takes longer than
   * a frame, and would stop the slide.
   */
  const slots = useMemo((): PaneSlot[] => {
    const panes = topology?.panes ?? [];
    const active = topology?.activePane;
    if (panes.length === 0 || !active) return [];

    // tmux's zoom, not Muxify's preference for it. The preference says what a
    // Session should arrive as and what the switch asks for; what is on screen
    // has to follow the Window, or unzooming from the laptop would leave this
    // showing one Pane stretched across a split.
    if (spansWindow) {
      const filling = (pane: Pane, part: PaneSlot['swipe']): PaneSlot => ({
        pane,
        box: { left: 0, top: -slide, width: windowArea.width, height: windowArea.height },
        rows: visibleGrid?.rows ?? pane.height,
        fillsWindow: true,
        swipe: part,
      });
      const covered = panes.find((pane) => pane.id === slidOverPaneId);
      if (covered) return [filling(covered, 'moves')];
      const leaving = panes.find((pane) => pane.id === leavingPaneId && pane.id !== active.id);
      return leaving ? [filling(active, 'waits'), filling(leaving, 'moves')] : [filling(active, 'moves')];
    }

    const boxes = paneBoxes(panes, windowArea);
    return panes.flatMap((pane) => {
      const box = boxes.get(pane.id);
      if (!box) return [];
      const placed = { ...box, top: box.top - slide };
      return [{ pane, box: placed, rows: pane.height, fillsWindow: false, swipe: 'still' }];
    });
  }, [topology, spansWindow, windowArea, slide, visibleGrid, leavingPaneId, slidOverPaneId]);

  /** Whether anything on screen spans the Window, which sizing needs to know. */
  const spanning = slots.length === 0 || slots.some((slot) => slot.fillsWindow);
  useEffect(() => {
    attach?.spanningSurface(spanning);
  }, [attach, spanning]);

  /**
   * What is on screen, written to the Log whenever it changes.
   *
   * The ruler or the Panes, each at its box — the one fact about a blank Pane
   * that nothing below this screen can record, because nothing below it knows
   * what was mounted. Described as a string first so that a render which
   * changed nothing says nothing.
   */
  const onScreen = useMemo(() => {
    if (slots.length === 0) {
      return (
        `the ruler alone at ${Math.round(windowArea.width)}x${Math.round(windowArea.height)}; ` +
        `the Topology has ${topology?.panes.length ?? 0} Panes, active ${activePaneId || 'none'}`
      );
    }
    return slots
      .map(
        (slot) =>
          `${slot.pane.id}${slot.pane.active ? '*' : ''}${slot.fillsWindow ? ' filling' : ''} at ` +
          `${Math.round(slot.box.left)},${Math.round(slot.box.top)} ` +
          `${Math.round(slot.box.width)}x${Math.round(slot.box.height)}, ${slot.rows} rows`,
      )
      .join(' | ');
  }, [slots, windowArea, topology, activePaneId]);
  useEffect(() => {
    say(`on screen: ${onScreen}`);
  }, [onScreen]);

  /**
   * Whether a sheet is up, forwarded as it changes.
   *
   * The *state*, not the edge: noticing a sheet closing used to be a ref here
   * whose only job was to remember the last render's value. What a closing
   * sheet means for the Client's size is the sizing module's business.
   */
  // Unread on visit: the Terminal Screen in focus shows the Attach's Panes, as a visit on the Mac does.
  useFocusEffect(useCallback(() => attach?.terminalFocused(), [attach]));

  const trackpadTargets: TrackpadTarget[] = slots.map((slot) => ({
    paneId: slot.pane.id,
    box: slot.box,
    grid: paneGrids.get(slot.pane.id) ?? (slot.fillsWindow && visibleGrid
      ? visibleGrid : { cols: slot.pane.width, rows: slot.rows }),
  }));
  const trackpadContext = JSON.stringify([
    state?.sessionName, topology?.activeWindow?.index, activePaneId,
    trackpadTargets, containerSize, fontSize,
  ]);
  useEffect(() => {
    attach?.sheetPresented(sheetOpen);
  }, [attach, sheetOpen]);

  const activeView = useCallback(
    () => (activePaneId === '' ? undefined : attach?.view(activePaneId)),
    [attach, activePaneId],
  );

  /**
   * One finger on a Pane, moving it through its Scrollback.
   *
   * The gesture is the library's own — the same pan and the same momentum it
   * would otherwise spend on ghostty's scrollback, which a Surface painted from
   * a capture does not have. Points become lines here because only this side
   * knows both the Pane's grid and the height it was laid out at.
   *
   * The fraction of a line left over is carried between frames rather than
   * dropped, so a slow drag moves at the speed of the finger instead of
   * stalling until a whole line has accumulated.
   */
  const handlePaneScroll = useCallback(
    (paneId: string, grid: Grid, height: number, points: number) => {
      if (!attach || grid.rows <= 0 || height <= 0) return;

      // A finger moving down pulls older output into view.
      carriedLines.current += points * (grid.rows / height) * SCROLL_SPEED;
      const lines = Math.trunc(carriedLines.current);
      if (lines === 0) return;
      carriedLines.current -= lines;

      attach.view(paneId).scroll(lines, grid);
    },
    [attach],
  );

  /**
   * A tap on an http or https link in the active Pane: the page opens in the
   * Web View, as a Phone Tab of the Pane's Window. See ADR 0055.
   */
  const openPhoneTab = useCallback(
    (url: string, window = attach?.state().topology.activeWindow?.id) => {
      if (!window) return;
      say(`a tap on ${url} opens a Phone Tab of ${window}`);
      router.replace(phoneTabRoute(url, window));
    },
    [attach, router],
  );

  /** A link that the Surface found under a tap in the Terminal View. */
  const openTerminalLink = useCallback((url: string) => {
    const open = linkOpen(url, 'terminal');
    if (open.kind === 'phoneTab') openPhoneTab(open.url);
  }, [openPhoneTab]);

  /** Open Link or Copy Link, from the edit menu of a Selection that lies in one link. */
  const takeSelectionLink = useCallback((url: string, action: 'open' | 'copy') => {
    if (action === 'open') openTerminalLink(url);
    else copyLink(url, raise);
  }, [openTerminalLink, raise]);

  /**
   * A tap at one cell of the active Pane, while something wants the mouse.
   *
   * See MouseLayer for why this does not go through the Surface's own gesture.
   */
  const handleTapCell = useCallback(
    async (column: number, row: number, point: SurfacePoint) => {
      const view = activeView();
      if (!view) return;
      // The Window the finger was on: the read below can take a round trip,
      // and the user can swipe to another Window in it.
      const window = attach?.state().topology.activeWindow?.id;
      // A link under the finger is the phone's to open, in the Scrollback too:
      // the user tapped what they see. The program gets no click, and the
      // keyboard stays as it is. Any other link, or none, or a read that
      // failed, is a tap as ever.
      const link = await view.linkAt(point, column, row).catch((error: unknown) => {
        say(`could not read the link under a tap: ${describeError(error)}`);
        return null;
      });
      if (view !== activeView() || !navigation.isFocused()) return;
      const open = link === null ? null : linkOpen(link, 'terminal');
      if (open?.kind === 'phoneTab') {
        openPhoneTab(open.url, window);
        return;
      }
      const wasScrolled = view.scrolledBack();
      view.click(column, row);
      // And the keyboard, because a tap on a terminal means both. This layer
      // takes the touch away from the Surface, which would otherwise have
      // raised it — so an application listening for the mouse, which is to say
      // Claude Code, was a Pane you could click but never type into. A tap
      // that only got as far as leaving the Scrollback is not that tap: it
      // spent itself coming back to the present.
      if (!wasScrolled) {
        attach?.setKeyboard('up');
        askKeyboardAgain();
      }
    },
    [activeView, attach, askKeyboardAgain, navigation, openPhoneTab],
  );

  /** A drag, already counted in whole lines by whoever owned the finger. */
  const handleScrollLines = useCallback(
    (lines: number, size: Grid) => {
      activeView()?.scroll(lines, size);
    },
    [activeView],
  );

  /**
   * A long press on a Pane: the Pane freezes and the Selection Layer gets
   * its text. See beginSelection on the Pane view.
   */
  const beginSelection = useCallback(
    (paneId: string, press: SurfacePoint) => {
      if (!attach) {
        say(`long press on ${paneId} with no Attach: no Selection`);
        return;
      }
      if (frozenView.current !== null) {
        say(`long press on ${paneId} while the Selection of ${frozenView.current.paneId()} is still held: no Selection`);
        return;
      }
      const view = attach.view(paneId);
      if (!view.beginSelection(press)) return;
      frozenView.current = view;
      setSelectionArea(windowArea);
    },
    [attach, windowArea],
  );

  /**
   * Ends the Selection: the Selection Layer closes and the Pane is live
   * again. Also what the Layer's own ending arrives as, which changes
   * nothing the second time.
   */
  const endSelection = useCallback(() => {
    const view = frozenView.current;
    if (view === null) return;
    frozenView.current = null;
    view.endSelection();
    setSelectionArea(null);
  }, []);

  // A Selection is of one Pane as it stands. Another Pane, Window or Session,
  // the loss of the Attach, and leaving the screen all end it.
  const activeWindowIndex = topology?.activeWindow?.index;
  const sessionName = state?.sessionName;
  useEffect(
    () => endSelection,
    [endSelection, activePaneId, activeWindowIndex, sessionName, attach],
  );

  /** A handle held at the top or bottom edge of a Selection: one more line. */
  const scrollSelection = useCallback(
    (paneId: string, grid: Grid, direction: 'up' | 'down') => {
      attach?.view(paneId).scroll(direction === 'up' ? 1 : -1, grid);
    },
    [attach],
  );

  /** The Pane the mouse layer belongs to, and only its rectangle. */
  const activeSlot = slots.find((slot) => slot.pane.id === activePaneId);

  /** Each Pane's Surface, as the Pane view sees it. Kept here as well, because a key is pressed into it. */
  const surfaces = useRef(new Map<string, ScreenSurface>());
  // To move the keyboard also takes longer than a frame, so it waits for the end of the slide, and then goes to the new Pane.
  const keyboardTarget: KeyboardTarget = slidOverPaneId === null ? plan.target : { kind: 'elsewhere' };
  const targetKind = keyboardTarget.kind;
  const targetPaneId = keyboardTarget.kind === 'pane' ? keyboardTarget.paneId : null;
  const hasActiveSlot = activeSlot !== undefined;
  /** The slot of the Surface that last said it took the keyboard. It stays mounted until the next one takes it: see keyboardHandOver. */
  const [keyboardHolder, setKeyboardHolder] = useState<PaneSlot | null>(null);
  const takerSlot = targetPaneId === null ? undefined : activeSlot;
  const handingOver = keyboardHandOver(keyboardHolder, takerSlot, slots);
  /** The slots on screen, and first the Surface that hands the keyboard over, off the screen. See keyboardHolder. */
  const mountedSlots = useMemo(
    (): PaneSlot[] => (handingOver ? [{ ...handingOver, fillsWindow: false, swipe: 'waits' }, ...slots] : slots),
    [handingOver, slots],
  );
  const mountedSlotsRef = useRef(mountedSlots);
  useEffect(() => {
    mountedSlotsRef.current = mountedSlots;
  }, [mountedSlots]);
  const keyboardTaken = useCallback((paneId: string, taken: boolean) => {
    say(`keyboard: Surface for ${paneId} ${taken ? 'took it' : 'was refused it'}`);
    const slot = mountedSlotsRef.current.find((each) => each.pane.id === paneId);
    if (slot) setKeyboardHolder((held) => (held?.pane.id === paneId ? held : slot));
  }, []);
  const optionsComposer = composerOpen && !chatShown && !otherInput;
  /**
   * The plan moves the system keyboard in two places, and nothing else moves
   * it. Each Pane's Surface gets the plan's target as its `keyboard` prop
   * (surfaceKeyboard), which the Surface applies natively, also as it enters
   * the window: the new Surface of a split takes the keyboard from the old
   * one before the old one leaves (keyboardHandOver). This effect moves the Composer's field,
   * and nothing else calls `focus` or `blur` on it. Every other part of the
   * screen sets the Keyboard Intent, or asks the plan again with
   * `askKeyboardAgain`. See keyboardPlan and ADR 0057.
   */
  useEffect(() => {
    if (targetKind === 'elsewhere') {
      // The Composer that Options opens is the screen's own input: the plan leaves it alone, so it is moved here.
      if (optionsComposer) void (optionsKeyboardUp ? composerInput.current?.focus() : composerInput.current?.blur())?.catch(() => {});
      return;
    }
    if (targetKind === 'composer') {
      say(`keyboard: docked Composer${composerInput.current ? '' : ' (no field yet)'}`);
      composerInput.current?.focus().then(
        (taken) => say(`keyboard: docked Composer took it: ${taken}`),
        () => say('keyboard: docked Composer is not mounted yet, its layout asks again'),
      );
      return;
    }
    if (targetPaneId !== null) {
      // The Surface takes it by its prop. This is said when the Surface is on screen.
      if (!hasActiveSlot) return;
      say('keyboard: focus');
      return;
    }
    say('keyboard: blur');
    // The docked Composer too: a keyboard that nobody wants is down, whichever field had it.
    if (chatShown) void composerInput.current?.blur().catch(() => {});
  }, [chatShown, targetKind, targetPaneId, hasActiveSlot, activePaneId, optionsComposer, optionsKeyboardUp, keyboardAsked]);
  // Unread on visit: the Chat View shows the active Pane alone.
  useEffect(() => {
    attach?.chatViewShown(chatShown);
    return () => attach?.chatViewShown(false);
  }, [attach, chatShown]);
  const mouseGrid = activeSlot
    ? activeSlot.fillsWindow
      ? visibleGrid
      : { cols: activeSlot.pane.width, rows: activeSlot.rows }
    : null;

  /**
   * A Surface for one Pane, arriving or going — with the grid it has reported,
   * if it has, so an Attach meeting a Surface that has been up for a while is
   * told both halves at once. See PaneSurfaceView for why that matters.
   *
   * The whole of what the screen does about painting. Which Surface belongs to
   * which Pane, whether both halves have arrived and what the cursor should do
   * are all the Pane view's, which is where they can be tested.
   */
  const adoptPaneSurface = useCallback(
    (paneId: string, ref: TerminalViewRef | null, grid: Grid | null) => {
      const surface = ref === null ? null : surfaceFor(ref);
      if (surface) surfaces.current.set(paneId, surface);
      else if (holder.current() === attach) surfaces.current.delete(paneId);
      attach?.surfaceForPane(paneId, surface, grid);
    },
    [attach, holder],
  );

  const overlaySurface = useCallback(
    (id: number, surface: OverlaySurface | null) => attach?.overlaySurface(id, surface),
    [attach],
  );

  const reportPaneGrid = useCallback(
    (paneId: string, grid: Grid) => {
      setPaneGrids((before) => {
        const known = before.get(paneId);
        return known?.cols === grid.cols && known.rows === grid.rows
          ? before : new Map(before).set(paneId, grid);
      });
      attach?.paneGridReported(paneId, grid);
    },
    [attach],
  );

  // A Pane Swipe brings the next Pane in once it is painted: before that its
  // Surface is invisible, and the swipe would slide in the bare background.
  const { panePainted } = swipe;
  useEffect(() => {
    if (activePaneId !== '' && painted.has(activePaneId)) panePainted(activePaneId);
  }, [painted, activePaneId, panePainted]);

  /**
   * The last grid a Surface spanning the Window reported, and the area it was
   * laid out in.
   *
   * Remembered so it can be told again. A Surface says its grid once per size,
   * and which Attach is listening at that moment is an accident of timing: the
   * holder swaps Attaches with a beat of nothing between them, and the ruler
   * that mounts in that beat reports into the gap. An Attach that arrives to a
   * grid nobody passed on waits for a settled grid forever — a Session that
   * shows Connecting and never connects. So whatever Attach is current is
   * told the grid on arrival, from here.
   */
  const windowGrid = useRef<{ grid: Grid; area: Extent } | null>(null);
  useEffect(() => {
    const known = windowGrid.current;
    if (attach && known) attach.windowGridReported(known.grid, known.area);
  }, [attach]);

  /**
   * A Surface that fills the Window reporting its grid.
   *
   * Only the single-Pane and zoomed cases go through here, and that is the
   * point: its grid *is* the Window's. A Pane in a split reports only its own
   * share, which would size the Window to a fraction of itself.
   */
  const reportWindowGrid = useCallback(
    ({ nativeEvent }: { nativeEvent: Grid }) => {
      const grid = { cols: nativeEvent.cols, rows: nativeEvent.rows };
      // The area the Surface was laid out in, which is the Window's and not
      // the container's: the cell metric is worked out by dividing one by the
      // other, and with the keyboard up the container is the smaller strip.
      windowGrid.current = { grid, area: windowArea };
      attach?.windowGridReported(grid, windowArea);
    },
    [attach, windowArea],
  );

  useEffect(() => attach?.onCopied((text) => {
    Clipboard.setStringAsync(text).then(() => {
      say(`text copied in tmux: ${text.length} characters`);
      raise.tell('Copied');
    }, (error: unknown) => {
      say(`text not copied: ${describeError(error)}`);
      raise.tell('Could not copy the text');
    });
  }), [attach, raise]);

  /** The active Pane's text onto the clipboard, with a word on how much. */
  const copyPaneText = useCallback(() => {
    if (!attach) return;
    void (async () => {
      try {
        const text = await attach.capturePaneText();
        await Clipboard.setStringAsync(text);
        const lines = text === '' ? 0 : text.split('\n').length;
        say(`Pane text copied: ${lines} ${plural(lines, 'line')}`);
        raise.tell('Pane text copied');
      } catch (error) {
        say(`Pane text not copied: ${describeError(error)}`);
        raise.tell('Could not copy the Pane text');
      }
    })();
  }, [attach, raise]);

  /**
   * Paste from the Surface's edit menu or from command-V on a hardware
   * keyboard. The Surface read the clipboard inside the system's own paste
   * action, so iOS asks nothing, and the text goes the same safe way in.
   */
  const pasteFromSurface = useCallback(
    (paneId: string, pasted: TerminalPasteEvent) => {
      if (!attach || move.snapshot().token) return;
      const destination = () => {
        const live = attach.state();
        return holder.current() === attach && takesKeys(live.typing) &&
          live.topology.activePane?.id === paneId ? attach : null;
      };
      const read = async (): Promise<Paste> => {
        const { imageUri } = pasted;
        if (!imageUri) return { kind: 'text', text: pasted.text ?? '' };
        const written = new File(imageUri);
        try {
          return { kind: 'image', file: await stageFile(imageUri, 'pasted-image.png', true) };
        } finally {
          if (written.exists) written.delete();
        }
      };
      // A paste of an image has let its file go, so it cannot be read a second time.
      const paste = () => void pasteInto(destination, raise, read, pasted.imageUri === undefined ? paste : undefined);
      paste();
    },
    [attach, holder, move, raise],
  );

  const clearPane = useCallback(() => attach?.clearPane(), [attach]);

  /**
   * Keys from the Key Row or the system keyboard, for one Pane. The first
   * carries whatever is armed, and spends it.
   *
   * With command, a key can be a Keyboard Shortcut, decided as for a
   * hardware keyboard. Every other key is pressed into the Pane's Surface, as
   * a hardware keyboard presses it, so ghostty does for it what it does for a
   * hardware key. What ghostty writes comes back through handlePaneInput.
   */
  const pressKeys = useCallback(
    (paneId: string, keys: readonly string[]) => {
      // A key is for the live Pane, not for the still picture of it.
      endSelection();
      const held = armedRef.current;
      armedRef.current = NO_MODIFIERS;
      if (anyArmed(held)) setArmed(NO_MODIFIERS);
      keys.forEach((key, index) => {
        const modifiers = index === 0 ? held : NO_MODIFIERS;
        const chord = commandChord(key, modifiers);
        if (chord !== undefined && performChord(chord)) return;
        if (!modifiers.cmd && move.input({ kind: 'press', press: {
          key, ctrl: modifiers.ctrl, alt: modifiers.alt, shift: false,
        } })) return;
        surfaces.current.get(paneId)?.pressKey(key, modifiers);
      });
    },
    [endSelection, move],
  );

  /**
   * Bytes typed into one Pane's Surface.
   *
   * Aimed at the Surface that sent them. Where they go is the Attach's to say:
   * a key from a Surface that no longer holds the keyboard, or one typed while
   * a split is being made, goes to the Pane in use.
   */
  const handlePaneInput = useCallback(
    (paneId: string, data: string) => {
      // The keyboard goes down when typing stops, but a hardware keyboard or a
      // key already on its way can still arrive. It has nowhere to go.
      const holding = move.snapshot().token !== null;
      if (!holding && (!typingOpen.current || holder.current() !== attach)) return;
      const view = holding ? null : attach?.view(paneId);
      // `data` is base64. The sibling `text` field must not be used: a
      // multi-byte character split across reads is corrupted by text decoding.
      //
      // What comes out of the Surface is not quite what a shell expects — every
      // keystroke arrives wrapped as a bracketed paste. See toShellInput.
      const typed = toShellInput(withoutTerminalReplies(base64ToBytes(data)));
      if (typed.length === 0) return;

      // A key is for the live Pane, not for the still picture of it.
      endSelection();
      for (const part of toTypedParts(typed)) {
        if (part.kind === 'press') {
          if (!move.input(part)) view?.press(part.press);
          continue;
        }
        // The system keyboard typed with a modifier armed. Its keys go back
        // into the Surface as key presses, the first with the modifier, so
        // they stay in the order they were typed.
        const keys = anyArmed(armedRef.current) ? typedKeys(part.bytes) : undefined;
        if (keys !== undefined) pressKeys(paneId, keys);
        else if (!move.input(part)) view?.type(part.bytes);
      }
    },
    [attach, endSelection, holder, move, pressKeys],
  );

  /**
   * The Keyboard button: the user wants the keyboard the other way from how it
   * shows. It sets what the user wants, and the keyboard plan moves the keyboard.
   */
  const toggleKeyboard = useCallback(() => {
    const up = !plan.keyboardShown;
    say(`Keyboard button, ${up ? 'up' : 'down'}`);
    // The Composer that Options opens has its own say: the Attach's Intent is for the Pane.
    if (composerOpen && !chatShown) setOptionsKeyboardUp(up);
    else attach?.setKeyboard(up ? 'up' : 'down');
    askKeyboardAgain();
  }, [attach, askKeyboardAgain, chatShown, composerOpen, plan.keyboardShown]);

  /** The user put the keyboard up in the docked Composer, or took it down: that is what the user wants now. */
  const onComposerKeyboard = useCallback((up: boolean) => {
    const intent = intentFromComposer(up, inputElsewhereRef.current);
    say(`keyboard: user ${up ? 'up' : 'down'} in the docked Composer → ${intent}`);
    if (intent !== null) attach?.setKeyboard(intent);
  }, [attach]);

  /** In the Chat View the Composer is always there, so Compose puts the cursor in it. */
  const toggleComposer = useCallback(() => {
    if (chatShown) {
      attach?.setKeyboard('up');
      askKeyboardAgain();
      return;
    }
    if (!composerOpen) {
      setArmed(NO_MODIFIERS);
      setOptionsKeyboardUp(true);
    }
    setComposerOpen((open) => !open);
  }, [attach, askKeyboardAgain, chatShown, composerOpen]);

  /**
   * Opens the Composer, when it is closed, and listens there. Speech goes into the Composer and never straight into the
   * Pane: its first words still change, and a program would get each change as keys.
   */
  const dictate = useCallback(() => {
    if (!attach || !activePaneId) return;
    if (!composerShown) toggleComposer();
    // A Draft that uploads takes no text.
    if (!busy(attach.composer.draft(activePaneId))) void voiceTyping.tap(attach.composer, activePaneId);
  }, [attach, activePaneId, composerShown, toggleComposer]);

  /** Puts the active Pane back at the live bottom, and the indicator with it. */
  const jumpToLatest = useCallback(() => {
    carriedLines.current = 0;
    activeView()?.jumpToLatest();
  }, [activeView]);

  const paneCards = useMemo((): PreviewCard[] => {
    if (!state) return [];
    const frames = paneTopologyFrames(state.topology.panes);
    return state.topology.panes.map((pane) => ({
      id: String(pane.index),
      title: directoryName(pane.path) || `Pane ${pane.index}`,
      detail: pane.command,
      current: pane.active,
      frame: frames.get(pane.index),
      preview: [],
    }));
  }, [state]);
  const openPanes = useCallback(() => {
    closeChooser();
    setPicker({ open: true });
    attach?.refreshTopology();
  }, [attach, closeChooser]);
  const showPickerError = useCallback((error: unknown) => {
    setPicker((previous) => (previous.open ? { ...previous, error: describeError(error) } : previous));
  }, []);
  const selectPane = useCallback((id: string) => {
    const pane = state?.topology.panes.find((each) => each.index === Number(id));
    if (!attach || !pane) return;
    attach.selectPane(pane.id);
    setPicker({ open: false });
  }, [attach, state]);

  /**
   * Typed keys that did not reach their Pane after a break, for the user to
   * decide about or to read. The Composer covers the place of the card, so
   * the card waits until the Composer closes.
   */
  const inputNotice = state && attach && !composerShown ? shownInputNotice(state.input, activePaneId) : null;
  /** The open Composer shows the held keys of its own Pane, which can hold its message. */
  const composerHeld = useMemo(() => {
    if (!composerShown) return null;
    const held = state?.input.find((notice) => notice.paneId === activePaneId && notice.kind === 'held');
    return held?.kind === 'held' ? inputNoticeCopy(held, activePaneId) : null;
  }, [composerShown, state?.input, activePaneId]);
  const heldNotice = useMemo(() => {
    if (!inputNotice || !attach) return null;
    const { paneId } = inputNotice;
    const copy = inputNoticeCopy(inputNotice, activePaneId);
    const openComposer = () => {
      setArmed(NO_MODIFIERS);
      setComposerOpen(true);
    };
    return heldKeysNotice({
      key: 'held-keys',
      kind: inputNotice.kind,
      copy,
      at: inputNotice.at,
      sendDisabled: !linkUp,
      onDiscard: () => attach.heldInput(paneId, 'discard'),
      onSend: () => attach.heldInput(paneId, 'send'),
      onCompose: () => {
        const moved = inputNotice.kind === 'discarded'
          ? attach.discardedInput(paneId, 'compose')
          : attach.heldInput(paneId, 'compose') && paneId === activePaneId;
        if (moved) openComposer();
      },
      onClose: () => attach.discardedInput(paneId, 'dismiss'),
    });
  }, [inputNotice, attach, activePaneId, linkUp]);

  /** One symbol of a pair key, into the active Pane with whatever is armed. */
  const pressSymbol = useCallback((symbol: string) => pressKeys(activePaneId, [symbol]), [activePaneId, pressKeys]);

  /** Escape, tab or an arrow from the Key Row, the same way. */
  const pressKey = useCallback((key: NamedKey) => pressSymbol(key.key), [pressSymbol]);

  /** A modifier tapped: on if it was off, and off if it was on. */
  const armModifier = useCallback((modifier: Modifier) => {
    setArmed((previous) => ({ ...previous, [modifier]: !previous[modifier] }));
  }, []);

  // Settle… from Options: the Host Screen card's confirm and write. Once the Topic is Settled the Terminal leaves it as Disconnect does.
  const topicWrites = useCardWrites(hostId ?? '');
  const settling = state?.topic ? topicWrites.writing(cardKey({ kind: 'topic', id: state.topic.id })) : false;

  /**
   * Where the Placeholders go: the place that the new Pane takes. A New Window
   * fills the Window, and so does a new Pane when the Zoom preference zooms it.
   * Such a new Pane slides in over the old one, from the side of the split.
   */
  const oldest = making[0]?.placeholder;
  /** One picture for the taps that wait together. */
  const makingAnimation = usePaneLoading(making.length > 0);
  const splitHalf = !activeSlot || state?.zoomed || oldest?.kind !== 'pane' || making.some(({ placeholder }) => placeholder.kind === 'window')
    ? null : { pane: activeSlot.box, direction: oldest.direction };
  const makingBox = placeholderBox(containerSize, splitHalf, splitHalf ? making.length : 1);
  const screenSize = useWindowDimensions();
  /** Whether a loading Pane covers the Pane that was split. Null for a tap that ended: it stays as it is until its row goes. */
  const inFront = (row: Making): boolean | null => {
    if (row.progress === 'failed' || row.tap === undefined) return true;
    if (state?.frontMake != null) return row.tap <= state.frontMake;
    return state?.staysOnPane ? false : null;
  };
  // The open taps are the newest ones: a tap that tmux answered waits only for the Topology to list its Pane.
  const placeholderOf = (row: (typeof making)[number]) => (
    <PlaceholderPane
      key={row.target}
      placeholder={row.placeholder}
      background={terminal.background}
      status={row}
      typed={row.progress === 'failed' ? '' : state?.typedForNew[activeMakes.indexOf(row) - (activeMakes.length - state.typedForNew.length)] ?? ''}
      foreground={terminal.foreground}
      dim={terminal.dim}
      animation={makingAnimation}
      accent={chrome.controlAccent}
    />
  );
  /** The Splits: the Panes sheet's bottom bar. The sheet closes at the tap, and the Placeholder shows what tmux has not answered. */
  const runSheetAction = useCallback(
    (id: string) => {
      say(`sheet action ${id}`);
      if (id === 'split-right' || id === 'split-down') runVerb(id);
      setPicker({ open: false });
    },
    [runVerb],
  );
  const hostName = useHostName(hostId);
  // A retry keeps its slot but takes the newest make hold.
  const activeMakes = making.filter((row) => row.progress !== 'failed').sort((a, b) => a.order - b.order);
  const newest = linkUp ? activeMakes.at(-1) : undefined;
  const target = newest?.target;
  const kind = newest?.placeholder.kind;
  const going = chooser.going;
  const settled = useReopenHere(hostId, state?.topic);
  const notice = useMemo((): HeaderTitle['notice'] => {
    if (state?.olderUnavailable) return { kind: 'note', text: 'Older output needs the link' };
    if (chooser.pickNotice?.kind === 'pick') return chooser.pickNotice;
    const text = kind ? (kind === 'window' ? 'Adding a Window' : 'Splitting the Pane')
      : going !== null ? `Going to ${going}` : settling ? 'Settling the Topic' : undefined;
    if (text === undefined) return chooser.pickNotice;
    return { kind: 'busy', key: target ?? text, text: `${text}…`, since: systemClock.now() };
  }, [target, kind, going, settling, state?.olderUnavailable, chooser.pickNotice]);

  /** The header's lines. Until a Topic read lands, a Topic's Session reads as a Session. */
  const headerTitle = useMemo((): HeaderTitle | null => {
    if (!state) return null;
    const program = topology?.activePane?.command ?? null;
    const title: HeaderTitle = topic
      ? { kind: 'topic', topic: topic.label, program, session: headerSessionName(topic, state.sessionName, chooser.topicWindows) }
      : { kind: 'session', session: state.sessionName, program };
    return notice === undefined ? title : { ...title, notice };
  }, [state, topology, topic, notice, chooser.topicWindows]);


  // Paste Path from the Go to sheet over this screen: the sheet closes with the path in this route, which takes it once.
  const { pastePath: pathToPaste } = useLocalSearchParams<{ pastePath?: string }>();
  useEffect(() => {
    if (!pathToPaste || !attach || paneView.undecided) return;
    router.setParams({ pastePath: undefined });
    pastePath(pathToPaste, paneView.chatShown ? 'chat' : 'terminal');
  }, [pathToPaste, attach, paneView.undecided, paneView.chatShown, pastePath, router]);

  const paneActions = useMemo(() => attach ? ({
    'split-right': () => runVerb('split-right'),
    'split-down': () => runVerb('split-down'),
    'clear-pane': clearPane,
    'copy-pane': copyPaneText,
  }) : null, [attach, runVerb, clearPane, copyPaneText]);

  const openGoTo = useMemo(() => hostId
    ? () => router.push({ pathname: '/go-to', params: { hostId } })
    : undefined, [hostId, router]);

  const swipeTo = swipe.swipe;
  const shortcutHandlers = useMemo<KeyboardHandlers>(() => attach && paneActions ? {
    ...(openGoTo ? { 'go-to': openGoTo } : {}),
    ...paneActions,
    'pane-left': () => attach.selectPaneToward('left'),
    'pane-down': () => attach.selectPaneToward('down'),
    'pane-up': () => attach.selectPaneToward('up'),
    'pane-right': () => attach.selectPaneToward('right'),
    'pane-next': () => swipeTo('left'),
    'pane-previous': () => swipeTo('right'),
    'switch-view': paneView.view === null ? undefined : switchView,
    // ⌘C is the system's Copy wherever a text has the keys.
    'copy-pane': inputElsewhere ? undefined : paneActions['copy-pane'],
  } : {}, [attach, openGoTo, paneActions, inputElsewhere, paneView.view, switchView, swipeTo]);
  useScreenKeyboardShortcuts(shortcutHandlers);

  const quickActions = useMemo(() => {
    const configured = settings.quickActions ?? DEFAULT_QUICK_ACTIONS;
    const tiles = (slots: QuickActionSlots) => slots.map(id => {
      if (id === null) return null;
      const { chord, title } = quickActionLabel(id, settings.keyboardShortcuts);
      return { id, chord, label: title };
    });
    return { ctrl: tiles(configured.ctrl), cmd: tiles(configured.cmd) };
  }, [settings.quickActions, settings.keyboardShortcuts]);

  const pickQuickAction = (action: QuickAction) => {
    if (moving) {
      if (!composerShown && !sheetOpen && navigation.isFocused()) runQuickAction(action, {
        control: key => move.input({ kind: 'press', press: { key, ctrl: true, alt: false, shift: false } }),
        paste: () => {}, goTo: () => {}, shortcut: () => {},
      });
      return;
    }
    if (!attach || !paneActions || composerShown || sheetOpen || !navigation.isFocused()) return;
    const hasTarget = () => {
      const live = attach.state();
      return holder.current() === attach && takesKeys(live.typing) &&
        live.sessionName === sessionName && live.topology.activePane?.id === activePaneId;
    };
    if (!hasTarget()) return;
    const surface = surfaces.current.get(activePaneId);
    if (!surface) return;
    endSelection();
    armedRef.current = NO_MODIFIERS;
    setArmed(NO_MODIFIERS);
    runQuickAction(action, {
      control: key => {
        if (hasTarget()) attach.view(activePaneId).press({ key, ctrl: true, alt: false, shift: false });
      },
      paste: () => surface.pressKey('v', { ...NO_MODIFIERS, cmd: true }),
      goTo: () => openGoTo?.(),
      shortcut: id => paneActions[id](),
    });
  };

  /** An entry of the Options table, said to the Log as it is asked for, so the Log shows what the user reached for. */
  const action = useCallback((
    id: string,
    label: string,
    systemImage: SFSymbol,
    run: () => void,
    over: { disabled?: boolean; destructive?: boolean } = {},
  ): OptionsItem => ({
    kind: 'action',
    id,
    label,
    systemImage,
    run: () => {
      say(`Options: ${label}`);
      run();
    },
    ...over,
  }), []);

  /**
   * The Pane actions that the Grip and the ⌘ tiles run, by id (ADR 0042). ⋯
   * shows only some of them: the others keep their home elsewhere, such as
   * the Key Row's Keyboard key or the Header's view icon (ADR 0070).
   */
  const paneCatalog = useMemo((): OptionsItem[] => [
    action(
      'compose',
      composerOpen && !chatShown ? 'Close composer' : 'Compose',
      'square.and.pencil',
      toggleComposer,
      { disabled: !activePaneId },
    ),
    action('keyboard', 'Keyboard', 'keyboard', toggleKeyboard),
    // An action and not a tick: a tick puts a column before every item of the menu.
    state?.zoomed
      ? action('zoom', 'Unzoom Pane', 'arrow.down.right.and.arrow.up.left', () => {
        say('Options: Zoom Pane off');
        attach?.setZoom(false);
      })
      : action('zoom', 'Zoom Pane', 'arrow.up.left.and.arrow.down.right', () => {
        say('Options: Zoom Pane on');
        attach?.setZoom(true);
      }),
    ...chatViewOption(paneView.view, chooseView),
    action('new-window', 'New Window', 'plus.rectangle', () => runVerb('new-window'), { disabled: !open }),
    // A Host with `topic-windows` opens a Window in a folder of the Topic: the folder rows are Add a Session's.
    ...(state?.topic && chooser.topicWindows ? [action('new-window-in', 'New Window in…', 'plus.rectangle.on.folder', () => {
      if (!hostId || !state.topic) return;
      router.push({ pathname: '/topic-add-session', params: { hostId, topicId: state.topic.id, newWindow: '1', fromAttach: '1',
        ...(topic ? { seed: topicSeedParam(topic) } : {}) } });
    })] : []),
    action('split-right', 'Split →', 'rectangle.split.2x1', () => runVerb('split-right'), { disabled: !open }),
    action('split-down', 'Split ↓', 'rectangle.split.1x2', () => runVerb('split-down'), { disabled: !open }),
    action('copy-pane', 'Copy Pane text', 'doc.on.clipboard', copyPaneText, { disabled: !activePaneId }),
  ], [
    action, composerOpen, chatShown, toggleComposer, activePaneId, toggleKeyboard, state?.zoomed, state?.topic, attach,
    paneView.view, chooseView, runVerb, open, chooser.topicWindows, hostId, router, topic, copyPaneText,
  ]);

  /**
   * The ⋯ menu (ADR 0070): the held Topic's menu, as its card's long press
   * builds it, then Zoom Pane and New Window, then Settle…, then Settings. An
   * Attach with no Topic has the attached Session's menu in the Topic's place,
   * with Kill Session… where Settle… is (ADR 0076). New Window is in a Window
   * submenu only with New Window in… beside it.
   */
  const { attachedSession, actOnAttachedSession } = chooser;
  const options = useMemo((): OptionsItem[] => {
    const pick = (id: string) => paneCatalog.filter((item) => item.kind !== 'divider' && item.id === id);
    const windowIn = pick('new-window-in');
    const pane: OptionsItem[] = [
      { kind: 'divider', id: 'pane' },
      ...pick('zoom'),
      ...(windowIn.length === 0
        ? pick('new-window')
        : [{ kind: 'menu', id: 'window', label: 'Window', systemImage: 'macwindow', items: [...pick('new-window'), ...windowIn] } satisfies OptionsItem]),
    ];
    const settings: OptionsItem[] = [
      { kind: 'divider', id: 'settings' },
      action('settings', 'Settings', 'gearshape', () => router.push('/settings')),
    ];
    /** The menu of what the Attach holds, its Pane's items before its items that end something. */
    const around = (title: string | undefined, sections: CardMenuItem[][], item: (entry: CardMenuItem) => OptionsItem[]): OptionsItem[] => {
      const group = (section: CardMenuItem[], index: number): OptionsItem[] => [
        { kind: 'divider', id: `held-${index}`, ...(index === 0 ? { title } : {}) },
        ...section.flatMap(item),
      ];
      return [
        ...sections.filter((section) => !endsSomething(section)).flatMap(group),
        ...pane,
        ...sections.filter(endsSomething).flatMap((section) => group(section, sections.length)),
        ...settings,
      ];
    };
    const held = state?.topic;
    if (!held) {
      // Before the live Listing has the Session, the menu has only the Pane's items: the Session's depend on where it is.
      const attached = attachedSession;
      if (attached === null) return [...pane, ...settings];
      const writeCard = (cardAction: CardAction) =>
        void topicWrites.order({ kind: 'live-session', session: attached.session.id }, { kind: 'action', action: cardAction });
      return around(attached.session.name, attached.menu, (entry) => {
        switch (entry.kind) {
          case 'action':
            return [action(entry.action, TOPIC_ACTION_LABEL[entry.action], TOPIC_ACTION_ICON[entry.action], () => writeCard(entry.action))];
          case 'session': {
            const { label, icon, destructive } = MENU_ITEM[entry.action];
            return [action(entry.action, label, icon, () => actOnAttachedSession(attached.session, entry.action), { destructive })];
          }
          default:
            // A Session's menu has no Topic items: `sessionOptionsMenu` leaves them out.
            return [];
        }
      });
    }
    const writeCard = (cardAction: CardAction) => void topicWrites.order({ kind: 'topic', id: held.id }, { kind: 'action', action: cardAction });
    const item = (entry: CardMenuItem): OptionsItem[] => {
      switch (entry.kind) {
        case 'action':
          return [action(entry.action, TOPIC_ACTION_LABEL[entry.action], TOPIC_ACTION_ICON[entry.action], () => writeCard(entry.action))];
        case 'edit-topic':
          return [action('edit-topic', 'Edit Topic…', 'square.and.pencil', () => {
            if (!topic || !hostId) return;
            router.push({ pathname: '/topic-edit', params: { hostId, topicId: topic.id,
              topic: fieldsParam({ title: topic.label, note: topic.note }) } });
          }, { disabled: !topic })];
        case 'add-session':
          return [action('add-session', 'Add a Session…', 'plus', () => {
            if (!hostId) return;
            router.push({ pathname: '/topic-add-session', params: { hostId, topicId: held.id,
              fromAttach: '1', ...(topic ? { seed: topicSeedParam(topic) } : {}) } });
          })];
        case 'close':
          return [action('settle', 'Settle…', TOPIC_ACTION_ICON.settle, () => {
            if (topic) topicWrites.askClose('settle', topic, disconnect);
          }, { disabled: !topic || settling })];
        default:
          // The card's other items fail in ⋯: `cardMenu` leaves them out of this place.
          return [];
      }
    };
    // Before the Topic's card is in a snapshot, the menu has no Mark, Bench or Pin: their items depend on where the card is.
    const sections = cardMenu({
      card: chooser.topicCard ?? { kind: 'topic', section: 'unbenched', mark: null },
      place: 'options',
      dormant: false,
      sessionActions: [],
      handlers: {
        wake: false, actions: chooser.topicCard !== null, editTopic: true, addSession: true, newWindowIn: chooser.topicWindows,
        move: false, settle: true, forget: false,
      },
    });
    return around(topic?.label, sections, item);
  }, [
    action, paneCatalog, state?.topic, topic, hostId, router, chooser.topicCard, chooser.topicWindows, attachedSession,
    actOnAttachedSession, topicWrites, settling, disconnect,
  ]);

  /**
   * What each Grip action does on this screen. Most are a Pane action of the
   * catalog, so a lift in the Fan does what the same item of ⋯ does and is
   * dimmed when that item is disabled.
   */
  const gripActions: GripActionRuns = {
    ...NO_GRIP_ACTIONS,
    'go-to': openGoTo,
    compose: optionRun(paneCatalog, 'compose'),
    dictate: attach && activePaneId ? dictate : undefined,
    options: () => setOptionsOpen(true),
    keyboard: optionRun(paneCatalog, 'keyboard'),
    'title-sheet': openTitleSheet,
    home: goHome,
    'split-right': optionRun(paneCatalog, 'split-right'),
    'split-down': optionRun(paneCatalog, 'split-down'),
    'new-window': optionRun(paneCatalog, 'new-window'),
    'new-window-in': optionRun(paneCatalog, 'new-window-in'),
    'zoom-pane': optionRun(paneCatalog, 'zoom'),
    'chat-view': optionRun(paneCatalog, 'chat-view'),
    paste: open && !composerShown ? () => pickQuickAction('paste') : undefined,
    'copy-pane': optionRun(paneCatalog, 'copy-pane'),
  };

  /**
   * The Chat View that the layer over the Surfaces draws, if any. It stays
   * mounted, unseen, once shown, so that the switch back to it is at once and
   * keeps its place. A Pane Swipe keeps the Pane it leaves in its Chat View
   * until it is off the screen, because the Chat View is what slides out.
   */
  const chatKey = `${hostId}\u0000${activePaneId}`;
  const feed = paneView.feed.kind === 'following' ? paneView.feed : null;
  const [chatMountedFor, setChatMountedFor] = useState<string | null>(null);
  useEffect(() => {
    if (chatShown) setChatMountedFor(chatKey);
  }, [chatShown, chatKey]);
  const pending = usePendingMessages(attach?.composer ?? null, activePaneId, feed?.conversation ?? null);
  // A Pane that the snapshot names as an Agent's shows its Chat View before the feed answers: "Starting …", or "Loading chat…" in the title.
  const { start } = paneView;
  const liveChat = feed && (chatShown || chatMountedFor === chatKey)
    ? { key: chatKey, conversation: feed.conversation, pending, statusSince: feed.statusSince, start, shown: chatShown }
    : chatShown ? { key: chatKey, conversation: null, pending, statusSince: null, start, shown: true } : null;
  const [lastLiveChat, setLastLiveChat] = useState(liveChat);
  if (leavingPaneId === null && !sameChat(lastLiveChat, liveChat)) setLastLiveChat(liveChat);
  const chatLayer = leavingPaneId === null ? liveChat : lastLiveChat;
  const readEntries = paneView.readEntries;
  // An answer "… in Terminal" shows the Terminal View of the Pane whose card it was, where the dialog is (interaction choice 9).
  const canAnswer = useCallback(() => !!attach && holder.current() === attach &&
    attach.state().typing.kind === 'open' && attach.state().topology.activePane?.id === activePaneId, [attach, holder, activePaneId]);
  const answers = useApprovalAnswers(hostId ?? '', undefined, linkUp, canAnswer);
  const chatLayerKey = chatLayer?.key ?? null;
  const toTerminal = useCallback(() => {
    const [host, pane] = (chatLayerKey ?? '').split('\u0000');
    if (host && pane) chatViewChoices.choose(host, pane, 'terminal');
  }, [chatLayerKey]);
  const approvals = useMemo(() => ({ answers, onToTerminal: toTerminal, onSheet: onAnswerSheet }), [answers, toTerminal, onAnswerSheet]);
  // With no card, the Composer's line is the way to the Approval in the terminal, by the same switch.
  const sendOff = useSendOff(chatKey, chatShown && feed ? feed.conversation : null, chatShown ? start : null, toTerminal);
  // Stop sends Esc into the Pane through its Lane, from the Scrollback too: the Chat View shows none.
  const pressIntoPane = useCallback((key: string) => {
    if (canAnswer()) attach?.view(activePaneId).pressNow(key);
  }, [attach, activePaneId, canAnswer]);
  const stop = useStop(chatKey, chatShown && feed ? feed.conversation : null, linkUp, pressIntoPane);
  // VoiceOver says each new Approval of the Pane once, in whichever view shows.
  const announced = useRef(new Set<string>());
  const openApprovals = feed?.conversation.approvals;
  useEffect(() => {
    for (const approval of openApprovals ?? []) {
      if (announced.current.has(approval.id)) continue;
      announced.current.add(approval.id);
      AccessibilityInfo.announceForAccessibility(`Approval waiting: ${approval.title}`);
    }
  }, [openApprovals]);
  // A Chat View, of this phone or another client, holds an Approval of the Pane, so its terminal shows no dialog.
  const held = heldApproval(paneView.view, feed?.conversation ?? null);
  const parentConversation = feed?.conversation.id ?? null;
  const openThread = useCallback((thread: EntryThread) => {
    if (hostId === undefined || parentConversation === null) return;
    say(`opens a sub-agent's chat (${thread.kind})`);
    router.push(threadRoute({
      hostId, thread, parent: parentConversation, pane: activePaneId || null, title: headerTitle,
      window: attach?.state().topology.activeWindow?.id ?? null,
    }));
  }, [hostId, parentConversation, activePaneId, router, headerTitle, attach]);
  /** A tap on a link in the Chat View: a web link is a Phone Tab, any other is iOS's (ADR 0061). */
  const openChatLink = useCallback((url: string) => {
    const open = linkOpen(url, 'chat');
    if (open.kind === 'phoneTab') openPhoneTab(open.url);
    else if (open.kind === 'system') void Linking.openURL(open.url).catch(() => undefined);
  }, [openPhoneTab]);
  /** An item of a Chat View link's menu, other than Open (ADR 0100). */
  const chatLinkAction = useCallback((url: string, action: LinkAction) => {
    say(`link menu: ${action} ${url}`);
    runLinkAction(url, action, raise);
  }, [raise]);

  const place = {
    hostName: attach?.hostName ?? opening.hostName,
    session: state?.sessionName ?? opening.session,
  };
  const cover = coverOf({
    missing,
    lookup,
    attach: state ? { typing: state.typing, step: state.step, paintedOnce: state.paintedOnce } : null,
    place,
  });

  const runCoverAction = useCoverAction({ opening, attach, hostId, chooseSession, say });
  const chat = useChatNotices({
    chatKey: chatLayerKey,
    shown: chatShown,
    conversation: chatLayer?.conversation ?? null,
    pending: chatLayer?.pending,
    start: chatLayer?.start ?? null,
    read: readEntries,
    onOlder: paneView.addOlder,
    onLeave: { label: 'Show Terminal', onPress: () => chooseView('terminal') },
  });
  // Something the user did that waits for the link: a Split or New Window, a Go to, a Settle, or keys typed into a new Pane.
  const actionWaits = activeMakes.length > 0 || chooser.going !== null || settling || (state?.typedForNew.length ?? 0) > 0 ||
    // Keys typed into the active Pane wait in its Lane while the link is lost (R10).
    (state?.input.some((one) => one.kind === 'waiting' && one.paneId === activePaneId) ?? false);
  const loss = transition.lost;
  const switchNotice = loss && heldKeysNotice({
    key: 'switch-loss', kind: 'lost', at: loss.at, sendDisabled: true,
    copy: inputNoticeCopy({ kind: 'lost', ...loss, paste: false, paneId: activePaneId }, activePaneId),
    onDiscard: move.dismiss, onCompose: move.dismiss, onSend: move.dismiss, onClose: move.dismiss,
  });
  const status = useTerminalStatus(hostId, place.hostName, state?.link, cover, runCoverAction, actionWaits);
  const ended = cover.kind === 'content' && cover.says.kind === 'failure' && cover.says.failure.stop === 'session-ended';
  const result = useTerminalResult(noticesOf(
    switchNotice,
    cover.kind !== 'connection-screen' && heldNotice,
    attach && !((moving || cover.kind === 'connection-screen') && state?.trouble?.text === BUSY) && troubleNotice(state?.trouble ?? null, attach.dismissTrouble),
    ...raisedNotices,
  ), [hostId, sessionName, activePaneId]);
  const line = state?.keyChanged || ended ? status : result.line ?? status;
  const titleNotice = (state?.heldPick ? undefined : line) ?? headerTitle?.notice ?? chat.status;
  // A write can finish after the form or row that started it has gone.
  const notices = noticesOf(
    ...leftWrites,
    ...topicWrites.notices,
    ...chooser.notices,
    saveNotice,
  );

  const panes = mountedSlots.map((slot) => (
    <PaneSurfaceView
      key={JSON.stringify([attach?.hostId, slot.pane.id])}
      slot={slot}
      painted={!moving && painted.has(slot.pane.id)}
      shortcutBar={plan.shortcutBar}
      keyboard={surfaceKeyboard(keyboardTarget, slot.pane.id)}
      keyboardAsked={keyboardAsked}
      font={fontSize}
      ligatures={settings.ligatures}
      pressHaptic={settings.pressHaptic}
      terminal={terminal}
      ansi={ansi}
      onRef={adoptPaneSurface}
      onPaneResize={reportPaneGrid}
      onWindowResize={slot.fillsWindow ? reportWindowGrid : undefined}
      onCell={reportCell}
      onInput={handlePaneInput}
      onScroll={handlePaneScroll}
      swipe={swipe}
      onSelect={(paneId) => attach?.selectPane(paneId)}
      // Beside its loading Pane, the Pane that was split takes the keys again when you touch it.
      onTouched={slot.pane.active && state?.frontMake != null ? () => attach?.selectPane(slot.pane.id) : undefined}
      selecting={selecting}
      onSelectionPress={beginSelection}
      onSelectionEnd={endSelection}
      onSelectionEdge={scrollSelection}
      onPaste={pasteFromSurface}
      onKeyboardTap={(focused) => attach?.setKeyboard(focused ? 'up' : 'down')}
      onKeyboardTaken={keyboardTaken}
      onLinkTap={openTerminalLink}
      onSelectionLink={takeSelectionLink}
    />
  ));
  // Keep the original React keys so the old Surfaces keep their pictures during the handover.
  const [previous, setPrevious] = useState<typeof panes>([]);
  useLayoutEffect(() => {
    if (moving || !screenFocused) return;
    return move.subscribe(() => {
      if (move.snapshot().phase === 'dim') setPrevious(panes);
    });
  });
  useLayoutEffect(() => {
    if (!moving && previous.length) setPrevious([]);
  }, [moving, previous]);
  const paneLayers = moving && previous.length
    ? [...previous, ...panes.filter((pane) => !previous.some((old) => old.key === pane.key))]
    : panes;

  return (
    <TerminalHeader
      launching={launching}
      hostName={hostName}
      title={headerTitle && titleNotice ? { ...headerTitle, notice: titleNotice } : headerTitle}
      approval={held && !state?.keyChanged && !state?.heldPick && !ended ? <ApprovalBar held={held} answers={answers} /> : null}
      statusTitle={settled && state ? (
        <PageStatusTitle title={topic?.label ?? state.sessionName} {...settled} onTitle={openTitleSheet} />
      ) : null}
      terminal={terminal}
      chrome={cover.kind === 'connection-screen' ? chrome : null}
      onTitle={openTitleSheet}
      options={options}
      view={paneView.view}
      chatShown={chatShown}
      onSwitchView={switchView}>
      <View
        ref={rootView}
        onLayout={() => rootView.current?.measureInWindow((x, y, width, height) => {
          setRootBounds({ x, y, width, height });
        })}
        style={[
          styles.container,
          // Under the docked Composer the Chat View's colour goes on to the bottom edge.
          { backgroundColor: chatShown ? CHAT_COLOURS.background : terminal.background },
        ]}>
        {/* The Theme decides this, not the phone: white glyphs over Solarized's
            near-white terminal are a status bar nobody can read. */}
        <StatusBar style={appearance === 'light' ? 'dark' : 'light'} />

        {/* A result from a closed sheet or a previous screen has no control here. */}
        <NoticeLayer
          notices={notices}
          style={[
            styles.surfaceArea,
            // The Chat View goes on up under the glass bar (ADR 0097). The Panes keep their own clip.
            { backgroundColor: chatShown ? CHAT_COLOURS.background : terminal.background, overflow: chatShown ? 'visible' : 'hidden' },
          ]}
          testID="surface-area"
          onLayout={({ nativeEvent }) => {
            const size = { width: nativeEvent.layout.width, height: nativeEvent.layout.height };
            say(
              `container ${Math.round(size.width)}x${Math.round(size.height)}` +
                (plan.keyboardShown ? ', keyboard up' : ''),
            );
            setContainerSize(size);
          }}>
          {/* Before there is a Topology there are no Panes to place, and nothing
              but a Surface can measure a cell — so one stands in as the ruler.
              That is the sizing module's decision, not this screen's; see its
              docblock. It is replaced by the real Panes the moment they are
              known, and their resync paints them. Nobody sees it: no Pane is
              painted on it, and an empty Surface shows ghostty's own cursor. */}
          {slots.length === 0 ? (
            <View
              // In the Window's box rather than filling the container, so that the
              // grid it measures is the Window's whatever the keyboard is doing.
              style={[styles.paneBox, styles.unseen, { left: 0, top: -slide, ...windowArea }]}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants">
              <TerminalView
                style={styles.surface}
                fontSize={fontSize}
                ligatures={settings.ligatures}
                accessoryBar={false}
                shortcutBar={false}
                theme={{
                  background: terminal.background,
                  foreground: terminal.foreground,
                  cursorColor: terminal.cursor,
                  palette: ansi ? [...ansi] : undefined,
                }}
                onResize={(event) => {
                  say(`the ruler reported ${event.nativeEvent.cols}x${event.nativeEvent.rows}`);
                  reportWindowGrid(event);
                  reportCell({ width: event.nativeEvent.cellWidth, height: event.nativeEvent.cellHeight });
                }}
              />
            </View>
          ) : null}

          <TrackpadScroll
            style={styles.panes}
            enabled={canType && screenFocused && !composerOpen && !sheetOpen && !chatShown}
            accessibilityElementsHidden={chatShown}
            importantForAccessibility={chatShown ? 'no-hide-descendants' : 'auto'}
            context={trackpadContext}
            targets={trackpadTargets}
            scrollSpeed={SCROLL_SPEED}
            selectionPane={frozenView.current?.paneId() ?? null}
            attach={attach}
            swipe={swipe}>
            {paneLayers}

            {state?.overlay && !chatShown ? (
              <TmuxOverlay
                key={state.overlay.id}
                overlay={state.overlay}
                top={overlayTop(containerSize.height, cellSize, state.overlay)}
                cell={cellSize}
                font={fontSize}
                ligatures={settings.ligatures}
                terminal={terminal}
                ansi={ansi}
                onSurface={overlaySurface}
              />
            ) : null}

            {/* Under the Scrollback chrome, and that ordering is the whole of
                whether the Jump to latest pill can be pressed. The layer covers
                the Pane and claims every touch in it, so drawn after the pill it
                took the pill's presses as well — and judged them by a terminal's
                rules rather than a button's, where ten points of finger travel is
                a scroll and not a tap. A press that drifted did nothing at all,
                except scroll further back. Measured: a fourteen-point drag on the
                pill left it exactly where it was. */}
            {/* Gone while a Selection is open: the touches are the Selection
                Layer's then, which is under this one. Not before the press
                that began it lifts: its finger is this layer's touch, and the
                selection follows it. */}
            {!chatShown && !state?.overlay && state?.mouseTracking && activeSlot && mouseGrid && (!selecting || mousePressHeld) ? (
              <MouseLayer
                box={activeSlot.box}
                grid={mouseGrid}
                cell={cellSize}
                onTap={handleTapCell}
                onLongPress={(press) => {
                  setMousePressHeld(true);
                  beginSelection(activePaneId, press);
                  // Held from here, so the rows that answer the press find a
                  // finger to follow even before it moves.
                  attach?.view(activePaneId).followSelectionPress(press, false);
                }}
                onPressMove={(point) => attach?.view(activePaneId).followSelectionPress(point, false)}
                onPressEnd={(point) => {
                  setMousePressHeld(false);
                  attach?.view(activePaneId).followSelectionPress(point, true);
                }}
                onScroll={(lines) => handleScrollLines(lines, mouseGrid)}
                swipe={swipe}
                pressHaptic={settings.pressHaptic}
                onTrace={(outcome, heldMs) => tracePress(activePaneId, 'mouse layer', outcome, heldMs)}
              />
            ) : null}

          </TrackpadScroll>
          <LoadingPass animation={animation} interrupt={dim || cover.kind === 'connection-screen' && !!cover.failure}>
            {loading ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: chrome.background }]} testID="switch-loading">
                {transition.confirmed && slots.length > 1 ? slots.map((slot) => (
                  <View key={slot.pane.id} style={[styles.paneBox, slot.box]}>
                    <PaneLoading animation={animation} color={chrome.controlAccent} />
                  </View>
                )) : (
                  // Centre a single M in the same frame as the Connection Screen, including the Key Row.
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
                    bottom: -plan.clearance.bottom - (plan.keyRow && !chatShown ? KEY_ROW_HEIGHT : 0),
                  }]}>
                    <PaneLoading animation={animation} color={chrome.controlAccent} />
                  </View>
                )}
              </View>
            ) : null}
          </LoadingPass>

          {chatLayer ? (
            <TrackpadSwipe
              style={StyleSheet.absoluteFill}
              pointerEvents="box-none"
              enabled={chatShown && screenFocused && !sheetOpen}
              swipe={swipe}
              width={containerSize.width}>
              <ChatView
                key={chatLayer.key}
                scrollKey={chatLayer.key}
                conversation={chatLayer.conversation}
                pending={chatLayer.pending}
                statusSince={chatLayer.statusSince}
                start={chatLayer.start}
                chat={chat}
                appearance={appearance}
                swipe={swipe}
                width={containerSize.width}
                barHeight={barHeight}
                shown={chatLayer.shown}
                read={readEntries}
                onOpenThread={openThread}
                onLink={openChatLink}
                onLinkAction={chatLinkAction}
                raise={raise}
                approvals={approvals}
              />
            </TrackpadSwipe>
          ) : null}

          {/* A split or New Window that tmux has not answered shows its Placeholder in the frame of the tap (D1). */}
          {making.length > 0 && splitHalf ? (
            <View style={[styles.makingBox, makingBox]} pointerEvents="box-none" testID="placeholders">
              {making.map((row) => (
                <View key={row.target} style={styles.place} onTouchStart={() => { if (row.tap !== undefined) attach?.showMake(row.tap); }}>
                  {placeholderOf(row)}
                </View>
              ))}
            </View>
          ) : null}
          {making.length > 0 && !splitHalf ? (
            <View style={styles.slidingPlaceholders} pointerEvents="box-none" testID="placeholders">
              {making.map((row) => (
                <MakingLayer key={row.target} entering={slideOf(row)} slideMs={PLACEHOLDER_SLIDE_MS}
                  front={inFront(row)} width={screenSize.width} height={screenSize.height}
                  onBack={() => row.progress === 'failed' ? row.close() : attach?.swipeMake('back')}
                  onAhead={() => attach?.swipeMake('ahead')}>
                  <View style={makingBox} pointerEvents="box-none">{placeholderOf(row)}</View>
                </MakingLayer>
              ))}
            </View>
          ) : null}

          {state?.scrolled && !chatShown ? (
            <>
              <ScrollRail
                position={state.scrolled}
                rows={visibleGrid?.rows ?? 0}
                palette={terminal}
              />
              <ScrollBackIndicator
                position={state.scrolled}
                palette={terminal}
                appearance={appearance}
                onPress={jumpToLatest}
              />
            </>
          ) : null}

          {/* It covers a terminal row cut at the top, so the Chat View, which has no rows of the terminal, needs none. */}
          {clippedRow > 0 && !chatShown ? (
            <View
              pointerEvents="none"
              style={{ position: 'absolute', top: 0, left: 0, right: 0, height: clippedRow, backgroundColor: terminal.background }}
            />
          ) : null}

          {/* Last, so it is over the mouse layer and a tap on it is the map's. */}
          {!chatShown && (topology?.panes.length ?? 0) > 1 ? (
            <LayoutMap
              panes={topology?.panes ?? []}
              appearance={appearance}
              palette={sheetPalette}
              {...(layoutMap === 'kept' ? { onPress: openPanes } : { shown: switchFlashed })}
            />
          ) : null}

          <EdgeGrip
            enabled={!selecting && !sheetOpen}
            actions={gripActions}
            titles={{ ...(composerOpen && !chatShown ? { compose: 'Close composer' } : {}), ...(chatShown ? { 'chat-view': 'Terminal View' } : {}) }}
            onFanChange={setFanOpen}
            {...switcher.grip}
            swipe={{ swipe, width: activeSlot?.box.width ?? containerSize.width }}
          />
          {cover.kind === 'content' && <HostKeyQuestion cover={cover} host={place.hostName}
            scrollback={{ olderUnavailable: !!state?.scrolled && !!state.olderUnavailable && !chatShown }}
            fingerprint={opening.lookup?.kind === 'failed' && opening.lookup.step === 'checking-host-key' ? opening.lookup.fingerprint : state?.fingerprint} onAction={runCoverAction} />}
        </NoticeLayer>

        <TerminalResultSheet result={result.result} close={result.close} />
        <TerminalResultSheet {...chat.stopped} />
        <PickerSheet
          title="Panes"
          isPresented={picker.open}
          onDismiss={() => setPicker({ open: false })}
          loading={false}
          error={picker.open ? picker.error : undefined}
          emptyMessage="No Panes in this Window"
          cards={paneCards}
          onSelect={selectPane}
          actions={PANE_ACTIONS}
          onAction={runSheetAction}
          zoom={state ? { on: state.zoomed, onChange: (on: boolean) => attach?.setZoom(on) } : undefined}
        />

        <TitleSheet {...chooser.sheet} hostName={hostName} />

        <OptionsSheet isPresented={optionsOpen} items={options} onClose={() => setOptionsOpen(false)} />

        {composerShown && attach && activePaneId ? (
          <ComposerPanel
            chooseSession={ended ? () => runCoverAction('choose-session') : undefined}
            key={`${attach.hostId}:${activePaneId}`}
            docked={chatShown}
            sendOff={sendOff}
            stop={chatShown ? { button: stop.button, onStop: stop.stop } : null}
            onKeyboardUser={chatShown ? onComposerKeyboard : undefined}
            onWantsFocusAgain={askKeyboardAgain}
            conversation={chatShown ? feed?.conversation ?? null : null}
            composer={attach.composer}
            paneId={activePaneId}
            connected={open}
            palette={chrome}
            appearance={appearance}
            inputRef={composerInput}
            held={composerHeld}
            onHeld={(action) => {
              attach.heldInput(activePaneId, action);
            }}
          />
        ) : null}
        {plan.keyRow && !composerShown && ended ? (
          <View style={{ paddingBottom: plan.clearance.bottom, backgroundColor: chrome.background }}>
            <Pressable testID="choose-session" accessibilityRole="button" onPress={() => runCoverAction('choose-session')}
              style={{ height: KEY_ROW_HEIGHT, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={{ color: chrome.controlAccent }}>Ended · Choose a Session</Text>
            </Pressable>
          </View>
        ) : plan.keyRow && !chatShown ? <KeyRow
          key={JSON.stringify([hostId, sessionName, activePaneId])}
          quickActions={quickActions}
          onQuickAction={pickQuickAction}
          armed={armed}
          onArm={armModifier}
          onKey={pressKey}
          onSymbol={pressSymbol}
          onPanes={hidePanesPicker ? undefined : openPanes}
          onDictate={attach && activePaneId && !sheetOpen ? dictate : undefined}
          onKeyboard={toggleKeyboard}
          keyboardVisible={plan.keyboardShown}
          keysDisabled={(!open && !moving) || composerOpen || sheetOpen || !screenFocused}
          // One Pane is when you reach for Split, so never disabled while keys go through.
          panesDisabled={!open || state?.keyChanged === true}
          below={plan.clearance.bottom}
        /> : <View style={{ height: plan.clearance.bottom }} pointerEvents="none" />}

        <EdgeDrawer {...switcher.drawer} hostName={hostName} />

        <ConnectionScreen
          tappedAt={transition.since ?? state?.openingSince}
          switching={loading}
          fingerprint={opening.lookup?.kind === 'failed' && opening.lookup.step === 'checking-host-key' ? opening.lookup.fingerprint : state?.fingerprint}
          hostId={hostId}
          link={state?.link}
          interrupt={moving || launching}
          cover={launching ? { kind: 'connection-screen', title: '', failure: null, actions: ['go-home'] }
            : cover.kind === 'connection-screen' && (!moving || cover.failure) ? cover : null}
          place={missing === null && place.hostName !== '' ? place : null}
          palette={chrome}
          appearance={appearance}
          onAction={runCoverAction}
        />
      </View>
    </TerminalHeader>
  );
}

/** A Pane's Surface as the screen has it: the Pane view's, with a key to press into it. */
interface ScreenSurface extends PaneSurface {
  /** Presses one key with these modifiers held, as a hardware keyboard does. */
  pressKey(key: string, modifiers: Modifiers): void;
}

/* eslint-enable react-hooks/refs, react-hooks/set-state-in-effect, react-hooks/preserve-manual-memoization */

/** The way a Placeholder that fills the Window comes in: a split from its own side, a New Window at once. */
function slideOf({ placeholder, slid }: Making) {
  if (placeholder.kind !== 'pane') return undefined;
  return (placeholder.direction === 'right' ? SlideInRight : SlideInDown).duration(PLACEHOLDER_SLIDE_MS).withCallback(() => {
    'worklet';
    scheduleOnRN(slid);
  });
}

/**
 * The `expo-libghostty` view, as the Pane view wants it.
 *
 * One of the seam's two adapters — the other is the recording fake in
 * `pane-view.test.ts` — and the only place in the app that knows the library
 * takes base64. Everything above deals in bytes, because a multi-byte
 * character split across two reads survives byte handling and does not survive
 * text decoding.
 */

function surfaceFor(ref: TerminalViewRef): ScreenSurface {
  return {
    nativeTag: () => ref.nativeTag(),
    readRows: readSurfaceRows,
    write: (bytes) => void ref.write(bytesToBase64(bytes)),
    showSelection: (rows, press) => void ref.showSelection(rows.rows, rows.top, press),
    endSelection: () => void ref.endSelection(),
    followSelectionPress: (point, lifted) => void ref.followSelectionPress(point.x, point.y, lifted),
    linkAt: (point) => ref.linkAt(point.x, point.y),
    pressKey: (key, modifiers) => void ref.pressKey(key, modifiers),
  };
}

/**
 * What a Temporary Client shows, over all the Panes: copy mode, a menu, a list or a prompt.
 *
 * It takes no touch and no keyboard. The Surface of the active Pane under it keeps both, so the keyboard does not
 * move, and the Attach gives the keys to tmux.
 */
function TmuxOverlay({ overlay, top, cell, font, ligatures, terminal, ansi, onSurface }: {
  overlay: ScreenOverlay;
  top: number;
  cell: Extent | null;
  font: number;
  ligatures: boolean;
  terminal: TerminalPalette;
  ansi: readonly string[] | undefined;
  onSurface: (id: number, surface: OverlaySurface | null) => void;
}) {
  const view = useRef<TerminalViewRef | null>(null);
  const { id, cols, rows, statusRows, shown } = overlay;
  const [grid, setGrid] = useState<Grid | null>(null);
  useEffect(() => {
    if (!grid || grid.cols < cols || grid.rows < rows + statusRows) return;
    let over = false;
    void (async () => {
      const ref = view.current;
      const tag = ref?.nativeTag();
      if (!ref || !tag) return;
      while (!over && !(await surfaceSized(tag, grid.cols, grid.rows))) await new Promise((resolve) => systemClock.after(SIZE_RETRY_MS, () => resolve(null)));
      if (!over) onSurface(id, { write: (bytes) => ref.write(bytesToBase64(bytes)) });
    })().catch((error: unknown) => say(`the overlay has no terminal: ${describeError(error)}`));
    return () => {
      over = true;
      onSurface(id, null);
    };
  }, [id, cols, rows, statusRows, grid, onSurface]);
  if (!cell) return null;
  return (
    <View
      // Half a cell more, so that a rounded width or height does not cost a column or a row.
      style={[styles.paneBox, { left: 0, top, width: (cols + 0.5) * cell.width, height: (rows + statusRows + 0.5) * cell.height }, shown ? null : styles.unseen]}
      pointerEvents="none"
      testID={shown ? 'tmux-overlay' : undefined}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}>
      <TerminalView
        ref={view}
        style={styles.surface}
        fontSize={font}
        ligatures={ligatures}
        accessoryBar={false}
        shortcutBar={false}
        theme={{
          background: terminal.background,
          foreground: terminal.foreground,
          cursorColor: terminal.cursor,
          palette: ansi ? [...ansi] : undefined,
        }}
        onResize={({ nativeEvent }) => setGrid({ cols: nativeEvent.cols, rows: nativeEvent.rows })}
      />
    </View>
  );
}

/**
 * One Pane's Surface, placed where the Layout puts it.
 *
 * The Surface is the library's and unchanged; what is new is that there may be
 * several of them, each with its own grid, cursor and palette against the one
 * shared `ghostty_app_t`. Only the Pane that fills the Window reports a grid
 * the Client is sized from — see `fillsWindow`.
 *
 * An inactive Pane is covered by a tap target rather than left live. Tapping
 * one should move tmux's active Pane to it, and a Surface taking first
 * responder instead would raise the keyboard over a Pane that is not the one
 * being typed into.
 *
 * Until its Pane is painted the Surface is laid out but not seen and not
 * touched: an empty Surface is ghostty's own cursor at 1;1, and a tap on it
 * would raise the keyboard over nothing.
 */
function PaneSurfaceView({
  slot,
  shortcutBar,
  keyboard,
  keyboardAsked,
  painted,
  font,
  ligatures,
  pressHaptic,
  terminal,
  ansi,
  onRef,
  onPaneResize,
  onWindowResize,
  onCell,
  onInput,
  onScroll,
  swipe,
  onSelect,
  onTouched,
  selecting,
  onSelectionPress,
  onSelectionEnd,
  onSelectionEdge,
  onPaste,
  onKeyboardTap,
  onKeyboardTaken,
  onLinkTap,
  onSelectionLink,
}: {
  slot: PaneSlot;
  /** The Surface's iPad shortcut bar is on. See keyboardPlan. */
  shortcutBar: boolean;
  /** What the Surface does with the system keyboard. See surfaceKeyboard. */
  keyboard: TerminalKeyboard['hold'];
  /** Counts the asks of the keyboard rule: a new one applies `keyboard` again. */
  keyboardAsked: number;
  /** Whether the Attach has painted this Pane's Surface. */
  painted: boolean;
  font: number;
  ligatures: boolean;
  /** A haptic as a long press on the Surface takes: a Diagnostics switch. */
  pressHaptic: boolean;
  terminal: TerminalPalette;
  ansi: readonly string[] | undefined;
  /** The Surface arriving or going, with the grid it has reported if any. */
  onRef: (paneId: string, ref: TerminalViewRef | null, grid: Grid | null) => void;
  onPaneResize: (paneId: string, grid: Grid) => void;
  onWindowResize?: (event: { nativeEvent: Grid }) => void;
  /** How big a cell is, which only the Surface knows. See cellSize. */
  onCell: (cell: Extent) => void;
  onInput: (paneId: string, data: string) => void;
  onScroll: (paneId: string, grid: Grid, height: number, points: number) => void;
  swipe: PaneSwipe;
  onSelect: (paneId: string) => void;
  /** Any touch on the Pane, before the Surface has it. */
  onTouched?: () => void;
  /** A Selection is open on the active Pane. */
  selecting: boolean;
  /** A long press on the Surface, which has no text until it is given some. */
  onSelectionPress: (paneId: string, press: SurfacePoint) => void;
  /** The Selection Layer closed its selection, or found no text to select. */
  onSelectionEnd: () => void;
  /** A handle of the Selection is held at the top or bottom edge. */
  onSelectionEdge: (paneId: string, grid: Grid, direction: 'up' | 'down') => void;
  onPaste: (paneId: string, pasted: TerminalPasteEvent) => void;
  /** A tap on the Surface raised the keyboard (true) or dismissed it (false). */
  onKeyboardTap: (focused: boolean) => void;
  /** The Surface applied `take` in the window, and became first responder or was refused. See keyboardHolder. */
  onKeyboardTaken: (paneId: string, taken: boolean) => void;
  /** A tap on the Surface landed on an http or https link, and was no tap for the keyboard. */
  onLinkTap: (url: string) => void;
  /** Open Link or Copy Link was chosen for the whole link that the Selection lies in. */
  onSelectionLink: (url: string, action: 'open' | 'copy') => void;
}) {
  /**
   * The grid this Surface last reported, or null before it has.
   *
   * Not the Pane's size from tmux, which is a guess about the Surface rather
   * than the Surface's own word; a Pane view painted at a guess is what the
   * Pane view was deepened to stop. Kept so the Surface can be introduced to
   * an Attach with its grid — see register.
   */
  const reported = useRef<Grid | null>(null);
  /** What a scroll is measured against: the Surface's grid, or tmux's until then. */
  const own = useRef<Grid>({ cols: slot.pane.width, rows: slot.rows });
  /** Where a touch on an inactive Pane started, so a drag is not a tap. */
  const from = useRef({ x: 0, y: 0 });
  /** How fast that touch is going sideways, which can make a short drag a swipe. */
  const sideways = useRef(createVelocityTracker());
  const paneId = slot.pane.id;
  /**
   * Stable, and that matters more than it looks.
   *
   * React calls a ref callback with null and then the instance whenever the
   * callback's identity changes — so an inline arrow here means the Surface is
   * unregistered and re-registered on every render. A resync that finished
   * during one of those gaps wrote its bytes to nothing, and the Pane stayed
   * blank until something else happened to write to it.
   *
   * It does change identity when the Attach does, and that is the one time it
   * should: the Surface is then handed to the new Attach — with the grid it
   * has already reported, because the Surface will not say it again for a
   * size that has not changed, and an Attach that has a Surface and no grid
   * paints nothing and raises no keyboard.
   */
  const register = useCallback(
    (ref: TerminalViewRef | null) => onRef(paneId, ref, reported.current),
    [onRef, paneId],
  );

  const surfaceKeyboardProp = useMemo(() => ({ hold: keyboard, asked: keyboardAsked }), [keyboard, keyboardAsked]);

  const { offset } = swipe;
  const part = slot.swipe;
  const { width } = slot.box;
  const moved = useAnimatedStyle(
    () => ({
      transform: [{ translateX: part === 'moves' ? offset.get() : part === 'waits' ? width : 0 }],
    }),
  );

  return (
    <Animated.View
      onTouchStart={onTouched}
      style={[styles.paneBox, slot.box, moved, painted ? null : styles.unseen]}
      pointerEvents={painted ? 'auto' : 'none'}
      accessibilityElementsHidden={!painted}
      importantForAccessibility={painted ? 'auto' : 'no-hide-descendants'}>
      <TerminalView
        ref={register}
        style={styles.surface}
        fontSize={font}
        ligatures={ligatures}
        pressHaptic={pressHaptic}
        // The library's own bar of ctrl/esc/tab/arrows above the keyboard,
        // and the iPad's undo, redo and Paste bar, both turned off by a local
        // patch. The Key Row stands in their place; see ADR 0003.
        accessoryBar={false}
        shortcutBar={shortcutBar}
        keyboard={surfaceKeyboardProp}
        theme={{
          background: terminal.background,
          foreground: terminal.foreground,
          cursorColor: terminal.cursor,
          // The sixteen colours everything on the Host actually paints with.
          // Undefined for the Default Theme, which is ghostty's own palette.
          palette: ansi ? [...ansi] : undefined,
        }}
        onResize={({ nativeEvent }) => {
          const grid = { cols: nativeEvent.cols, rows: nativeEvent.rows };
          say(`Surface for ${slot.pane.id} reported ${grid.cols}x${grid.rows}`);
          reported.current = grid;
          own.current = grid;
          onWindowResize?.({ nativeEvent });
          onPaneResize(slot.pane.id, grid);
          onCell({ width: nativeEvent.cellWidth, height: nativeEvent.cellHeight });
        }}
        onInput={({ nativeEvent }) => onInput(slot.pane.id, nativeEvent.data)}
        // The Scrollback is tmux's, so the gesture has to be Muxify's:
        // ghostty would otherwise spend it on one of its own that does not
        // exist here. The library locks the drag to one axis when it begins:
        // a vertical drag is the scroll and a horizontal one is the swipe,
        // which says how far it has gone and ticks at its commit point.
        // Needs the local patch.
        ownsScrollGesture
        // With no other Pane to go to, a sideways drag is a scroll, and does
        // not tick for a swipe that cannot happen.
        swipes={swipe.swipes}
        onScroll={({ nativeEvent }) =>
          onScroll(slot.pane.id, own.current, slot.box.height, nativeEvent.points)
        }
        onSwipeProgress={({ nativeEvent }) =>
          swipe.drag(nativeEvent.translation, nativeEvent.width, false)
        }
        onSwipe={({ nativeEvent }) => swipe.swipe(nativeEvent.direction)}
        onSwipeCancel={swipe.cancel}
        // The Selection Layer, which the local patch adds: iOS text selection
        // over the Surface, with its text read from tmux. See ADR 0014.
        onSelectionPress={({ nativeEvent }) =>
          onSelectionPress(slot.pane.id, { x: nativeEvent.x, y: nativeEvent.y })
        }
        onSelectionEnd={onSelectionEnd}
        onSelectionEdge={({ nativeEvent }) =>
          onSelectionEdge(slot.pane.id, own.current, nativeEvent.direction)
        }
        onPaste={({ nativeEvent }) => onPaste(slot.pane.id, nativeEvent)}
        onKeyboardTap={({ nativeEvent }) => onKeyboardTap(nativeEvent.focused)}
        onKeyboardTaken={({ nativeEvent }) => onKeyboardTaken(paneId, nativeEvent.taken)}
        // A tap on a link, which the local patch finds with ghostty's own link
        // finding before the tap can raise the keyboard.
        onLinkTap={({ nativeEvent }) => onLinkTap(nativeEvent.url)}
        onSelectionLink={({ nativeEvent }) => onSelectionLink(nativeEvent.url, nativeEvent.action)}
        // Where each long press on the Surface ended, for the Log (D4). The
        // Surface times the hold itself, so it says how long only by its
        // outcome.
        onSelectionTrace={({ nativeEvent }) => tracePress(paneId, 'Surface', nativeEvent.outcome)}
      />

      {/* The seam, and only the seam. A rectangle per Pane drew a rule along
          the bottom of the Window and another along the top, neither of which
          divides anything, and doubled every line between Panes — each side of
          it drawing its own. A Pane that does not start at the Window's own
          edge has a neighbour there, so that is where the line goes, and the
          Pane on the far side of it draws nothing. It sits in the cell tmux
          keeps for a separator, which the two Panes share half each. */}
      {!slot.fillsWindow && slot.pane.top > 0 ? (
        <View pointerEvents="none" style={[styles.seamTop, { backgroundColor: terminal.dim }]} />
      ) : null}
      {!slot.fillsWindow && slot.pane.left > 0 ? (
        <View pointerEvents="none" style={[styles.seamLeft, { backgroundColor: terminal.dim }]} />
      ) : null}

      {!slot.fillsWindow && !slot.pane.active ? (
        <View
          style={StyleSheet.absoluteFill}
          // A Selection handle at the seam reaches over this Pane, and a
          // short drag of it read here as a tap that changed Pane.
          pointerEvents={selecting ? 'none' : 'auto'}
          accessibilityRole="button"
          accessibilityLabel={`Pane ${slot.pane.index}`}
          onStartShouldSetResponder={() => true}
          onResponderGrant={({ nativeEvent }: GestureResponderEvent) => {
            from.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
            sideways.current.clear();
            sideways.current.add(nativeEvent.locationX, systemClock.now());
          }}
          onResponderMove={({ nativeEvent }: GestureResponderEvent) => {
            const dx = nativeEvent.locationX - from.current.x;
            const dy = nativeEvent.locationY - from.current.y;
            sideways.current.add(nativeEvent.locationX, systemClock.now());
            if (Math.hypot(dx, dy) > TAP_SLOP && panAxis(dx, dy) === 'horizontal') {
              swipe.drag(dx, width, true);
            }
          }}
          // A tap, not a drag. Without the slop a finger that started on the
          // other Pane on its way somewhere moved the keyboard with it. A
          // horizontal drag is the same swipe as on the active Pane.
          onResponderRelease={({ nativeEvent }: GestureResponderEvent) => {
            const dx = nativeEvent.locationX - from.current.x;
            const dy = nativeEvent.locationY - from.current.y;
            if (Math.hypot(dx, dy) <= TAP_SLOP) {
              onSelect(slot.pane.id);
              return;
            }
            const direction =
              panAxis(dx, dy) === 'horizontal' ? swipeOf(dx, width, sideways.current.velocity(systemClock.now())) : null;
            if (direction) swipe.swipe(direction);
            else swipe.cancel();
          }}
          onResponderTerminate={swipe.cancel}
        />
      ) : null}
    </Animated.View>
  );
}

/** How far a finger may travel and still be a tap rather than a drag, in points. */
const TAP_SLOP = 10;

/** How long a finger stays still to be a long press: the Selection Layer's own 0.35 s. */
const LONG_PRESS_MS = 350;

/** How far a finger held for a long press may drift: the Selection Layer's `allowableMovement`. */
const LONG_PRESS_SLOP = 20;

/** What the Jump to latest pill claims beyond its own edges, to reach 44pt. */
const PILL_SLOP = { top: 8, bottom: 8, left: 12, right: 12 };

/**
 * The finger, while an application in the Pane is listening for the mouse.
 *
 * It covers the Surface and takes every touch: a tap becomes a click at the
 * cell underneath, and a vertical drag becomes wheel notches — which is what
 * the application would get from any terminal, and what makes Claude Code's
 * "Jump to bottom", vim's status line or a file in a picker tappable at all.
 * A horizontal drag is the swipe to another Pane, on the same axis lock as the
 * Surface's own gesture, so the application gets nothing from it. See panAxis.
 *
 * Why a layer rather than the Surface's own gesture. A tap already means
 * something there — it raises the keyboard — and that behaviour lives in the
 * library, below anything this app can reach. Wrapping the Surface in a
 * gesture recogniser of our own was tried and is worse than either outcome: it
 * loses the race to the library's own recogniser, so no click is sent, while
 * still cancelling the touch, so the keyboard stops rising too.
 *
 * So the trade is made explicitly and only where it is wanted. While something
 * is listening for the mouse the finger belongs to it, and the keyboard is
 * raised from the Key Row — which is what that button is for. The moment nothing
 * is listening this layer is gone and the Surface behaves exactly as it did.
 */
function MouseLayer({
  box,
  grid,
  cell,
  onTap,
  onLongPress,
  onPressMove,
  onPressEnd,
  onScroll,
  swipe,
  pressHaptic,
  onTrace,
}: {
  box: PaneBox;
  grid: Grid;
  /** How big a cell is, or null before a Surface has said. See cellOf. */
  cell: Extent | null;
  /** `point` is where the finger lifted, in points from the layer's top left. */
  onTap: (column: number, row: number, point: SurfacePoint) => void;
  /** A finger held still: the start of a Selection, and no click. */
  onLongPress: (press: SurfacePoint) => void;
  /** That finger moved on without lifting: the Selection grows with it. */
  onPressMove: (point: SurfacePoint) => void;
  /** That finger lifted, or the touch was taken away. */
  onPressEnd: (point: SurfacePoint) => void;
  onScroll: (lines: number) => void;
  swipe: PaneSwipe;
  /** A haptic as the long press takes: a Diagnostics switch. */
  pressHaptic: boolean;
  /** Where a touch held long enough to be a press ended, and how long it was down. */
  onTrace: (outcome: PressOutcome, heldMs: number) => void;
}) {
  const size = useRef({ width: 0, height: 0 });
  /** When the finger landed, for the Log line of a press that did not take. */
  const downAt = useRef(0);
  const origin = useRef({ x: 0, y: 0 });
  const previous = useRef(0);
  /** What the drag is for, or null while the touch could still be a tap. */
  const axis = useRef<PanAxis | null>(null);
  /**
   * Where a horizontal drag began: where the finger left the tap slop, which
   * is where the Surface's own gesture counts from. The Pane does not jump.
   */
  const swipeFrom = useRef(0);
  /** How fast the finger is going sideways, which can make a short drag a swipe. */
  const sideways = useRef(createVelocityTracker());
  /** Fractions of a line a slow drag has not yet spent. */
  const carried = useRef(0);
  /** Where the finger has been lately, which is what a flick is worth. */
  const track = useRef(createVelocityTracker());
  /** When it last moved, so a finger that stopped before lifting throws nothing. */
  const movedAt = useRef(0);
  /** The frame loop a flick is coasting on, so a new touch can stop it. */
  const coasting = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  /** Runs out when the finger has been still long enough to be a long press. */
  const holding = useRef<Timer | null>(null);
  /** A long press is down: its release is not a tap, and it ends once. */
  const held = useRef(false);
  /** Where that long press's finger last was. */
  const lastPoint = useRef<SurfacePoint>({ x: 0, y: 0 });
  // Gone with the press still down, the release never comes: end it here.
  const endHeldPress = useEffectEvent(() => {
    if (held.current) onPressEnd(lastPoint.current);
  });
  useEffect(() => () => endHeldPress(), []);
  const stopHolding = useCallback(() => {
    systemClock.cancel(holding.current);
    holding.current = null;
  }, []);

  /** Points of travel, banked until they make whole lines. */
  const spend = useCallback(
    (points: number) => {
      const { height } = size.current;
      if (height <= 0 || grid.rows <= 0) return;
      // A finger moving down pulls older output into view, which is the same
      // sign the Surface's own scroll reports.
      const lineHeight = cell && cell.height > 0 ? cell.height : height / grid.rows;
      carried.current += (points / lineHeight) * SCROLL_SPEED;
      const lines = Math.trunc(carried.current);
      if (lines === 0) return;
      carried.current -= lines;
      onScroll(lines);
    },
    [cell, grid.rows, onScroll],
  );

  const stopCoasting = useCallback(() => {
    if (coasting.current === null) return;
    cancelAnimationFrame(coasting.current);
    coasting.current = null;
  }, []);

  /**
   * Keeps a flick going after the finger has gone.
   *
   * The Surface's own gesture gets this from the terminal library, which ends
   * a pan by decaying the velocity on a display link. This layer takes the
   * finger instead whenever something is listening for the mouse — which on a
   * phone is most of the time, because that is what Claude Code and vim do —
   * and without this a flick there stopped dead on release. Same constants, so
   * both feel the same. See coast.
   */
  const fling = useCallback(
    (velocity: number) => {
      stopCoasting();
      if (!isFlick(velocity)) return;
      let speedNow = velocity;
      let lastFrame = systemClock.now();
      const frame = () => {
        const now = systemClock.now();
        const seconds = Math.min(0.05, (now - lastFrame) / 1000);
        lastFrame = now;
        const step = coast(speedNow, seconds);
        if (!step.moving) {
          coasting.current = null;
          return;
        }
        speedNow = step.velocity;
        spend(step.points);
        coasting.current = requestAnimationFrame(frame);
      };
      coasting.current = requestAnimationFrame(frame);
    },
    [spend, stopCoasting],
  );

  useEffect(() => stopCoasting, [stopCoasting]);
  useEffect(() => stopHolding, [stopHolding]);

  return (
    <View
      style={[styles.paneBox, box]}
      testID="mouse-layer"
      onLayout={({ nativeEvent }) => {
        size.current = { width: nativeEvent.layout.width, height: nativeEvent.layout.height };
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={({ nativeEvent }: GestureResponderEvent) => {
        // A finger landing stops whatever the last one threw, exactly as
        // catching a scroll view does.
        stopCoasting();
        origin.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
        previous.current = nativeEvent.locationY;
        axis.current = null;
        carried.current = 0;
        track.current.clear();
        movedAt.current = systemClock.now();
        track.current.add(nativeEvent.locationY, movedAt.current);
        // The application takes every touch here, so the long press that
        // the Surface would see is timed here. It starts where the finger is
        // when it fires, as the Surface's does, not where it landed.
        lastPoint.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
        held.current = false;
        stopHolding();
        downAt.current = systemClock.now();
        holding.current = systemClock.after(LONG_PRESS_MS, () => {
          holding.current = null;
          held.current = true;
          if (pressHaptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
          onTrace('began', systemClock.now() - downAt.current);
          onLongPress(lastPoint.current);
        });
      }}
      onResponderMove={({ nativeEvent }: GestureResponderEvent) => {
        if (axis.current === null) {
          lastPoint.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
          const dx = nativeEvent.locationX - origin.current.x;
          const dy = nativeEvent.locationY - origin.current.y;
          // A drag starts only past the long press's slop, as on the
          // Surface: a finger held to select drifts.
          if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) {
            const way = panAxis(dx, dy);
            if (way !== 'horizontal') {
              axis.current = way;
            } else {
              // With no other Pane to go to, a sideways drag is the wheel, as
              // on the Surface.
              axis.current = swipe.swipes ? 'horizontal' : 'vertical';
            }
          }
          if (axis.current !== null && holding.current !== null) {
            stopHolding();
            onTrace('drifted', systemClock.now() - downAt.current);
          }
          if (axis.current === 'horizontal') {
            swipeFrom.current = nativeEvent.locationX;
            sideways.current.clear();
          }
        }
        if (held.current) {
          lastPoint.current = { x: nativeEvent.locationX, y: nativeEvent.locationY };
          onPressMove(lastPoint.current);
          return;
        }
        // Still a press: the program gets no wheel yet. The drift is spent
        // once the drag turns out to be a scroll.
        if (axis.current === null) return;
        if (axis.current === 'horizontal') {
          sideways.current.add(nativeEvent.locationX, systemClock.now());
          swipe.drag(nativeEvent.locationX - swipeFrom.current, size.current.width, true);
          return;
        }

        // The last moment of the drag rather than the whole of it: what a
        // flick is worth is how fast the finger was going when it left, not
        // how fast it went on the way there.
        movedAt.current = systemClock.now();
        track.current.add(nativeEvent.locationY, movedAt.current);

        spend(nativeEvent.locationY - previous.current);
        previous.current = nativeEvent.locationY;
      }}
      onResponderRelease={({ nativeEvent }: GestureResponderEvent) => {
        const { width, height } = size.current;
        if (holding.current !== null) onTrace('lifted', systemClock.now() - downAt.current);
        stopHolding();
        if (held.current) {
          held.current = false;
          onPressEnd({ x: nativeEvent.locationX, y: nativeEvent.locationY });
          return;
        }
        if (axis.current === 'horizontal') {
          const direction = swipeOf(
            nativeEvent.locationX - swipeFrom.current,
            width,
            sideways.current.velocity(systemClock.now()),
          );
          if (direction) swipe.swipe(direction);
          else swipe.cancel();
          return;
        }
        if (axis.current === 'vertical') {
          // Stale by more than a frame or two means the finger had already
          // stopped before it lifted, which is a placement rather than a throw.
          const now = systemClock.now();
          if (now - movedAt.current < 80) fling(track.current.velocity(now));
          return;
        }
        if (width <= 0 || height <= 0) return;
        // A finger that drifted inside the press's slop and lifted early is
        // neither a drag nor a tap.
        const dx = nativeEvent.locationX - origin.current.x;
        const dy = nativeEvent.locationY - origin.current.y;
        if (Math.hypot(dx, dy) > TAP_SLOP) return;
        onTap(
          cellOf(nativeEvent.locationX, cell?.width, width, grid.cols),
          cellOf(nativeEvent.locationY, cell?.height, height, grid.rows),
          { x: nativeEvent.locationX, y: nativeEvent.locationY },
        );
      }}
      onResponderTerminate={() => {
        stopCoasting();
        if (holding.current !== null) onTrace('cancelled', systemClock.now() - downAt.current);
        stopHolding();
        if (held.current) {
          held.current = false;
          onPressEnd(lastPoint.current);
        }
        if (axis.current === 'horizontal') swipe.cancel();
      }}
    />
  );
}


/**
 * A hairline down the right edge saying where in the Scrollback you are.
 *
 * Deliberately almost invisible, and only while a drag has actually moved:
 * it is an orientation cue on a phone-sized screen, not a control. Nothing
 * grabs it — the finger scrolls the Surface itself — so it is drawn without a
 * track, because a track would suggest otherwise.
 *
 * The arithmetic is the whole buffer, not just what has scrolled off: the
 * thumb is the visible rows as a share of Scrollback plus screen, and it sits
 * `back` lines up from the bottom of that.
 */
function ScrollRail({
  position,
  rows,
  palette,
}: {
  position: { back: number; scrollbackLines: number };
  rows: number;
  palette: TerminalPalette;
}) {
  const total = position.scrollbackLines + Math.max(1, rows);
  const thumb = Math.max(RAIL_MIN_FRACTION, Math.max(1, rows) / total);
  // Clamped so the thumb cannot be pushed off the bottom by its own minimum.
  const top = Math.min(1 - thumb, (position.scrollbackLines - position.back) / total);

  return (
    <View style={styles.rail} pointerEvents="none" testID="scroll-rail">
      <View
        style={[
          styles.railThumb,
          {
            backgroundColor: palette.foreground,
            top: `${Math.max(0, top) * 100}%`,
            height: `${thumb * 100}%`,
          },
        ]}
      />
    </View>
  );
}

/**
 * Says how far back the Pane is being viewed, and takes you back.
 *
 * Shown only while it is true, and it is tmux's own count of the Scrollback
 * rather than one this app kept — the two part company as soon as the
 * Scrollback runs out under a flick, and a number that is quietly wrong is
 * worse than no number.
 *
 * It doubles as the way out, because the two things a finger wants here are
 * "how far am I" and "take me back", and remux offers neither: its scrolled
 * pane has no indicator and no jump, so the only way down is to drag all the
 * way back by hand.
 */
function ScrollBackIndicator({
  position,
  palette,
  appearance,
  onPress,
}: {
  position: { back: number; scrollbackLines: number };
  palette: TerminalPalette;
  appearance: 'light' | 'dark';
  onPress: () => void;
}) {
  const atOldest = position.back >= position.scrollbackLines;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Jump to latest"
      // The pill is as tall as its own text and sits at the very bottom of the
      // Pane, which makes it the smallest target in the app at around thirty
      // points. iOS asks for forty-four, and a thumb reaching past the Key Row
      // for it is not aiming carefully. The slop costs nothing: there is
      // nothing else down there to press.
      hitSlop={PILL_SLOP}
      style={styles.scrollPill}
      testID="scroll-position">
      {isGlassEffectAPIAvailable() ? (
        <GlassView
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { borderRadius: 999 }]}
          glassEffectStyle="regular"
          colorScheme={appearance}
          isInteractive
        />
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.background, borderRadius: 999 }]} />
      )}
      <ThemedText type="code" style={[styles.scrollPillText, { color: palette.foreground }]}>
        {atOldest ? `oldest of ${position.scrollbackLines} lines` : `${position.back} lines back`}
      </ThemedText>
      <ThemedText type="code" style={[styles.scrollPillAction, { color: palette.foreground }]}>
        Jump to latest
      </ThemedText>
    </Pressable>
  );
}

const PANE_ACTIONS: SheetAction[] = [
  { id: 'split-right', label: 'Split →' },
  { id: 'split-down', label: 'Split ↓' },
];

const NOTHING_PAINTED: ReadonlySet<string> = new Set();

interface ChatLayer { key: string; conversation: unknown; pending: unknown; statusSince: number | null; start: AgentStart | null; shown: boolean }

function sameChat(a: ChatLayer | null, b: ChatLayer | null): boolean {
  if (a === null || b === null) return a === b;
  return a.key === b.key && a.conversation === b.conversation && a.pending === b.pending && a.statusSince === b.statusSince && a.start?.agent === b.start?.agent && a.start?.since === b.start?.since && a.shown === b.shown;
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}

/** The shortest the rail's thumb may get, so it never vanishes entirely. */
const RAIL_MIN_FRACTION = 0.04;

const styles = StyleSheet.create({
  rail: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    right: 2,
    width: 2,
  },
  railThumb: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderRadius: 1,
    // Barely there on purpose: enough to find with an eye that is looking for
    // it, not enough to read as chrome over somebody's output.
    opacity: 0.25,
  },
  scrollPill: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  scrollPillText: {
    fontSize: 13,
  },
  scrollPillAction: {
    fontSize: 13,
    fontWeight: '600',
    opacity: 0.7,
  },
  container: {
    flex: 1,
  },
  surfaceArea: {
    flex: 1,
    // The Window is taller than this while the keyboard is up, and slid; what
    // is past either edge is clipped rather than drawn under the glass Key Row.
    overflow: 'hidden',
  },
  // The Panes, clipped also while the Chat View lets the Surface area draw
  // past its top (ADR 0097).
  panes: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  paneBox: {
    position: 'absolute',
    overflow: 'hidden',
  },
  /** Each Placeholder fills it, the newest on top. The clip hides one that is still on its way in. */
  slidingPlaceholders: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  place: { flex: 1 },
  /** The Placeholders' column: they share the height equally. */
  makingBox: {
    position: 'absolute',
    flexDirection: 'column',
  },
  // Quiet: a division, not a frame. Drawn in the Theme's dim tone so it reads
  // as part of the terminal rather than as chrome laid over it.
  seamTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    opacity: 0.5,
  },
  seamLeft: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    opacity: 0.5,
  },
  surface: {
    flex: 1,
  },
  /** Laid out and measuring, but not seen, not touched and not read out. */
  unseen: {
    opacity: 0,
  },
});
