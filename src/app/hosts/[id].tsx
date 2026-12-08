import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import {
  Button,
  Host,
  Picker,
  Section,
  SwipeActions,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  animation,
  Animation,
  background,
  environment,
  ignoreSafeArea,
  listRowBackground,
  padding,
  pickerStyle,
  scrollContentBackground,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { placeTabRoute } from '@/browser/place-tab-route';
import { fieldsParam } from '@/topics/topic-edit';
import { topicSeedParam } from '@/topics/topic-detail';
import { benchLineOffers, type BenchLineOffer } from '@/topics/bench-line';
import { GoToRows, useGoToNotices } from '@/components/go-to-rows';
import { NoticeForm } from '@/components/notice-form';
import { useNoticeInset } from '@/components/notice-inset';
import { NoticeLayer } from '@/components/notice-layer';
import { MoreRows } from '@/components/more-rows';
import {
  HostScreenRowView,
  rowKey,
  type MoveRole,
  type RowActions,
  type TopicRow,
} from '@/components/host-screen-row-view';
import { HeaderBand } from '@/components/header-band';
import { TabSwipe } from '@/components/tab-swipe';
import { SectionHeader } from '@/components/section-header';
import { hostProblemWords } from '@/domain/cover';
import {
  cardOf,
  cardTitle,
  firstReadAnswered,
  hostScreen,
  hostScreenNotice,
  hostScreenNotices,
  hostScreenTabs,
  menuCard,
  tabOnShow,
  type CardRow,
  type HostScreenInput,
  type HostScreenRow,
  type HostScreenSection,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import { findCardRow, moveTargetLabel, moveTargets, type MoveTarget } from '@/domain/host-screen-move';
import { useCardWrites } from '@/hooks/use-card-writes';
import { useGoTo } from '@/hooks/use-go-to';
import { useHostRecords } from '@/hooks/use-host-records';
import { useFailureEvent } from '@/hooks/use-failure-event';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { limitRows, useRowBudget } from '@/hooks/use-row-budget';
import { usePushEnded } from '@/navigation/use-push-ended';
import { useHostListing } from '@/hooks/use-host-listing';
import { useSessionActions, type SessionSheet } from '@/hooks/use-session-actions';
import { useScreenKeyboardShortcuts } from '@/keyboard/key-commands';
import { systemClock } from '@/lib/clock';
import { toggled } from '@/lib/toggled';
import { useSettings } from '@/settings/settings-context';
import type { PlaceTab } from '@/storage/records';
import { useAttachHolder, useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import type { BoardCard } from '@/topics/board-card';
import { lastReceived, lastSnapshot } from '@/topics/host-topics';
import {
  allowsFullSwipe,
  closeAlert,
  readAction,
  SWIPE_LABEL,
  TOPIC_ACTION_ICON,
  TOPIC_ACTION_LABEL,
  type CardAction,
} from '@/topics/topic-action';
import type { Drop } from '@/topics/topic-drop';

const TAB_NAMES: Record<HostScreenTab, string> = { board: 'Board', sessions: 'Sessions' };

/**
 * A Host: its Board or its Sessions, as the Mac's Sidebar shows them, and
 * Go to in the bar at the bottom.
 *
 * It draws the tab that hostScreen returns. While the Go to field has the
 * keys, the Go to list stands in place of the tab.
 */
export default function HostScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { settings, appearance, palette, rememberHostScreenTab, saveNotice } = useSettings();

  const [opened, setOpened] = useState<ReadonlySet<OpenableRow>>(new Set());
  const { host, recent } = useHostRecords(id);
  const hostListing = useHostListing(id);
  const { listing, topics, freshness, sessionsOnly, problem, retry: retryHost, retrying } = hostListing;
  /** The card the user moves: picked from its menu, until a target or Cancel is tapped. */
  const [moving, setMoving] = useState<BoardCard | null>(null);

  /**
   * Which Session, if any, this phone is attached to right now.
   *
   * A Connection is the app's and not a screen's, so this screen is a *reader*
   * of it: the row for an attached Session says what it is doing and offers to
   * end it, and tapping it goes back to the Terminal Screen without touching
   * the Connection. See ADR 0007.
   */
  const holder = useAttachHolder();
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedHere =
    attach && attach.hostId === id && attachState ? attachState : null;

  const tabs = hostScreenTabs(topics);
  const tab = tabOnShow(settings.hostScreenTabs?.[id], tabs);
  const switchTab = () => rememberHostScreenTab(id, tabs[(tabs.indexOf(tab) + 1) % tabs.length]!);
  const search = useRef<SearchBarCommands>(null);
  const field = useMemo(() => ({
    clear: () => search.current?.setText(''),
    // The bar's own Cancel ends its search itself, so the screen ends it only for a pick or an Escape.
    end: () => search.current?.cancelSearch(),
  }), []);
  // A pick: a Place with a Tab opens the page, in the Terminal Screen's place.
  const entered = useCallback((tab: PlaceTab | null) => {
    router.push(tab ? placeTabRoute(tab) : '/terminal');
  }, [router]);
  const go = useGoTo({ hostId: id, host, recent, hostListing, attachedSession: attachedHere?.sessionName, field, onEntered: entered });
  const { mode: goTo, hasGoTo, hostEntry } = go;
  const disconnect = useCallback(() => {
    void holder.disconnect();
  }, [holder]);

  const newTopic = () => router.push({ pathname: sessionsOnly ? '/topic-form' : '/new-topic', params: { hostId: id } });
  const newSessionAtFolder = () => {
    go.open('paths');
    search.current?.focus();
  };

  const input: Omit<HostScreenInput, 'opened'> = {
    tab,
    listing,
    topics,
    attach: attachedHere === null ? null : { sessionName: attachedHere.sessionName, topic: attachedHere.topic?.id ?? null },
    appearance,
    problem: problem === null ? null : hostProblemWords(problem, host?.displayName ?? 'the Host'),
    freshness,
  };
  // A move opens the Bench: a card cannot go where the list hides it.
  const movingSections = moving === null ? [] : hostScreen({ ...input, opened: new Set([...opened, 'bench']) });
  // A Listing pushed during the move can drop the picked card, and the move ends with it.
  const picked = moving === null ? undefined : findCardRow(movingSections, moving);
  const targets = picked === undefined ? null : moveTargets(movingSections, cardOf(picked));
  const sections = targets === null ? hostScreen({ ...input, opened }) : movingSections;
  // The tab's rows wait for the push to end, then mount a few a frame.
  const tabRows = sections.reduce((count, section) => count + section.rows.length, 0);
  const tabBudget = useRowBudget(tabRows, usePushEnded());
  // The bar stays while another screen covers this one, so it is there in the
  // first frame of a pop or a back swipe, and the page does not move when it comes.
  // Every Host Server serves Go to, so its field is there from the first frame and the page does not move when the Topics come.
  const barShown = !sessionsOnly && targets === null;
  useScreenKeyboardShortcuts({
    ...(barShown ? { 'go-to': () => search.current?.focus(), 'new-topic': newTopic } : {}),
    ...(tabs.length > 1 && goTo === null && targets === null ? { 'switch-tab': switchTab } : {}),
    ...(goTo === null ? {} : { ...go.keys, 'list-close': go.close }),
  });

  const toggleOpened = (row: OpenableRow) => setOpened((shown) => toggled(shown, row));

  const cardWrites = useCardWrites(id);
  const actFromMenu = (card: BoardCard, action: CardAction) => cardWrites.order(card, { kind: 'action', action });
  const moveLine = (card: BoardCard, { side, move }: BenchLineOffer) => cardWrites.order(card, { kind: 'bench-line', side, move });
  const dropOnHost = (card: BoardCard, drop: Drop) => cardWrites.order(card, { kind: 'drop', drop });
  // The targets come from the newest Listing the Host Server pushed.
  const startMove = (row: CardRow) => setMoving(cardOf(row));
  const sendMove = (card: BoardCard, target: MoveTarget) => {
    setMoving(null);
    void (target.kind === 'drop' ? dropOnHost(card, target.drop) : actFromMenu(card, target.action));
  };

  const askClose = (close: 'settle' | 'forget') => (row: TopicRow) => {
    const alert = closeAlert(close, row.label);
    Alert.alert(alert.title, alert.message, [
      { text: TOPIC_ACTION_LABEL[alert.keep], onPress: () => void cardWrites.close(row.id, alert.keep) },
      { text: TOPIC_ACTION_LABEL[alert.stop], style: 'destructive', onPress: () => void cardWrites.close(row.id, alert.stop) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const sessionActions = useSessionActions(id, useCallback((sheet: SessionSheet) => router.push(sheet), [router]));

  const actions: RowActions = {
    onOpenSession: hostEntry.openSession,
    onOpenTopic: (row) => hostEntry.openTopic(row.seed),
    onOpenBoardSession: hostEntry.openBoardSession,
    isBusy: (busy) => hostEntry.busyCard === busy || cardWrites.writing(busy) || sessionActions.writing(busy),
    isOpening: (name) => hostEntry.busySession === name,
    onSessionAction: sessionActions.act,
    onWake: (row, wake) => void cardWrites.order(cardOf(row), { kind: 'wake', wake }),
    onCardAction: (row, action) => void actFromMenu(cardOf(row), action),
    benchLineOffers: (row) => {
      const snapshot = lastSnapshot(topics);
      return snapshot === null ? [] : benchLineOffers(snapshot, cardOf(row));
    },
    onBenchLine: (row, offer) => void moveLine(cardOf(row), offer),
    onMove: startMove,
    onEditTopic: (row) => router.push({ pathname: '/topic-edit', params: { hostId: id, topicId: row.id,
      topic: fieldsParam({ title: row.label, note: row.note, tags: row.seed.tags }) } }),
    onAddSession: (row) => router.push({ pathname: '/topic-add-session', params: { hostId: id, topicId: row.id, seed: topicSeedParam(row.seed) } }),
    onSettle: askClose('settle'),
    onForget: askClose('forget'),
    onToggle: toggleOpened,
  };

  // While a card moves, a tap does not leave the screen, and no row has a menu or a swipe.
  const movingActions: RowActions = {
    onOpenSession: () => {},
    onOpenTopic: () => {},
    onToggle: toggleOpened,
  };

  const moveRole = (row: HostScreenRow): MoveRole => {
    if (picked === undefined || targets === null) return { kind: 'none' };
    if (row === picked) return { kind: 'picked' };
    const target = targets.rows.get(row);
    return target === undefined
      ? { kind: 'none' }
      : {
          kind: 'target',
          label: moveTargetLabel(target),
          card: target.kind === 'order' ? cardTitle(picked) : undefined,
          onPress: () => sendMove(cardOf(picked), target),
        };
  };

  const renderRow = (row: HostScreenRow, index: number) => {
    const key = rowKey(row, index);
    if (targets !== null) {
      return <HostScreenRowView key={key} row={row} palette={palette} actions={movingActions} move={moveRole(row)} />;
    }
    if (row.kind === 'topic' || row.kind === 'board-session') {
      const swipe = readAction(menuCard(row));
      if (swipe !== null) {
        return (
          <SwipeActions key={key}>
            <HostScreenRowView row={row} palette={palette} actions={actions} />
            <SwipeActions.Actions allowsFullSwipe={allowsFullSwipe(swipe)}>
              <Button
                label={SWIPE_LABEL[swipe]}
                systemImage={TOPIC_ACTION_ICON[swipe]}
                onPress={() => void actFromMenu(cardOf(row), swipe)}
                modifiers={[accessibilityLabel(`${TOPIC_ACTION_LABEL[swipe]} ${cardTitle(row)}`)]}
              />
            </SwipeActions.Actions>
          </SwipeActions>
        );
      }
    }
    if (row.kind !== 'session' || attachedHere?.sessionName !== row.name) {
      return <HostScreenRowView key={key} row={row} palette={palette} actions={actions} />;
    }
    return (
      <SwipeActions key={key}>
        <HostScreenRowView row={row} palette={palette} attached={{ phase: attachedHere.phase, onDisconnect: disconnect }} actions={actions} />
        <SwipeActions.Actions>
          <Button
            label="Disconnect"
            systemImage="bolt.slash"
            role="destructive"
            onPress={disconnect}
            // Said outright, because the Form's own tint reaches in here and
            // paints the role's red over in accent.
            modifiers={[tint(palette.destructive), accessibilityLabel(`Disconnect ${row.name}`)]}
          />
        </SwipeActions.Actions>
      </SwipeActions>
    );
  };

  const renderSection = (section: HostScreenSection) => (
    <Section
      key={section.id}
      header={
        section.title === null ? undefined : <SectionHeader palette={palette}>{section.title}</SectionHeader>
      }
      modifiers={[listRowBackground(palette.rowSurface)]}>
      {section.rows.map(renderRow)}
    </Section>
  );

  // While the Go to field has the keys, the Go to list stands over the tab.
  // A Go to opened before the Host turned out to have no Host Server goes with its field.
  const goToShown = goTo !== null && !sessionsOnly;
  const goToContent = goToShown ? <GoToRows go={go} palette={palette} appearance={appearance} /> : null;
  const answered = firstReadAnswered(input);
  const onShowTab = !answered ? null : (
    <>
      {limitRows(sections, tabBudget.budget).map(renderSection)}
      {tabBudget.budget < tabRows ? <MoreRows onAppear={tabBudget.more} palette={palette} /> : null}
    </>
  );

  const tabNotices = hostScreenNotices({ ...input, opened });
  // The one failure of the tab that the user can close: a refusal over rows that still work, or a list not updated.
  const refusal = tabNotices.find((notice) => (notice.kind === 'refused' && !notice.blocks) || notice.kind === 'not-updated');
  const refusalEvent = useFailureEvent(refusal?.kind === 'refused' || refusal?.kind === 'not-updated' ? refusal.message : null);
  const goToNotices = useGoToNotices(go, { hostProblemShown: true });
  const notices: ScreenNotice[] = noticesOf(
    ...tabNotices.map((notice) => notice === refusal && refusalEvent.closed ? null : hostScreenNotice(notice, {
      retrying, onRetry: retryHost, closing: { at: refusalEvent.at, onClose: refusalEvent.close }, now: systemClock.now(),
    })),
    !answered && { kind: 'wait', key: 'host-first-read', title: `Reading ${host?.displayName ?? 'the Host'}…` },
    goToNotices.write,
    goToShown && goToNotices.read,
    ...goToNotices.entry,
    ...cardWrites.notices,
    ...sessionActions.notices,
    saveNotice,
  );

  const swiftUIColors = [
    // See settings.tsx: SwiftUI follows the phone, not the app.
    environment('colorScheme', appearance),
    background(palette.background),
    tint(palette.controlAccent),
  ];
  const pickerShown = tabs.length > 1 && targets === null && answered;

  // A SwiftUI Host keeps an old top inset when it moves, as when the tab
  // control comes and goes with Go to. So React Native puts the content below
  // the bar, and each SwiftUI Host ignores its top inset.
  const noTopInset = ignoreSafeArea({ regions: 'container', edges: 'top' });

  return (
    <HeaderBand>
      <Stack.Screen
        options={{
          title: picked === undefined ? (host?.displayName ?? 'Host') : `Moving ${picked.kind === 'topic' ? picked.label : picked.name}`,
        }}
      />

      <Stack.Toolbar placement="right">
        {targets === null ? null : (
          <Stack.Toolbar.Button accessibilityLabel="Cancel Move" onPress={() => setMoving(null)}>
            Cancel
          </Stack.Toolbar.Button>
        )}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Host Options">
          <Stack.Toolbar.Label>Options</Stack.Toolbar.Label>
          <Stack.Toolbar.MenuAction
            hidden={hasGoTo}
            icon="terminal"
            onPress={() => router.push({ pathname: '/session-form', params: { hostId: id } })}>
            New Session
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction hidden={hasGoTo || sessionsOnly} icon="folder.badge.plus" onPress={newTopic}>
            New Topic
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            hidden={!hasGoTo}
            icon="envelope.open"
            onPress={() => void sessionActions.order({ kind: 'mark-all-read' })}>
            Mark All as Read
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction icon="list.bullet" onPress={() => router.push({ pathname: '/chooser-lists', params: { hostId: id } })}>
            Configure chooser
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>

      {barShown ? (
        <>
          <Stack.SearchBar
            ref={search}
            placeholder={goTo === 'paths' ? 'New Session at a folder' : go.tag ? `Go to #${go.tag}` : 'Go to'}
            autoCapitalize="none"
            onFocus={() => go.open('all')}
            onChangeText={(event) => go.change(event.nativeEvent.text ?? '')}
            onSearchButtonPress={go.submit}
            onCancelButtonPress={go.reset}
          />
          <Stack.Toolbar placement="bottom">
            <Stack.Toolbar.SearchBarSlot />
            <Stack.Toolbar.Spacer />
            <Stack.Toolbar.Menu icon="plus" accessibilityLabel="New">
              <Stack.Toolbar.MenuAction icon="folder.badge.plus" onPress={newTopic}>
                New Topic
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction icon="terminal" onPress={newSessionAtFolder}>
                New Session at a folder
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar>
        </>
      ) : null}

      {/* Go to stands over the tab, which stays mounted under it: opening and closing Go to mounts no tab row. */}
      <NoticeLayer notices={notices}>
        <View style={styles.fill}>
        <View style={styles.fill} accessibilityElementsHidden={goTo !== null} importantForAccessibility={goTo === null ? 'auto' : 'no-hide-descendants'}>
          <TabSwipe
            tabs={tabs}
            tab={tab}
            enabled={pickerShown && goTo === null}
            onSwitch={(next) => rememberHostScreenTab(id, next)}
            header={(shown) =>
              pickerShown ? (
                <TabPicker tabs={tabs} shown={shown} onSelect={(next) => rememberHostScreenTab(id, next)} modifiers={[...swiftUIColors, noTopInset]} />
              ) : null
            }
            renderTab={(each) => (
              <Host style={styles.fill} matchContents={false}>
                <VStack spacing={0} modifiers={[...swiftUIColors, noTopInset]}>
                  {/* A new push animates the rows it adds, drops or moves, as SwiftUI's List does. */}
                  <NoticeForm underBanner={!pickerShown} modifiers={[scrollContentBackground('hidden'), animation(Animation.default, lastReceived(topics)?.at ?? 0)]}>
                    {each === tab ? onShowTab : limitRows(hostScreen({ ...input, tab: each, opened }), tabBudget.budget).map(renderSection)}
                  </NoticeForm>
                </VStack>
              </Host>
            )}
          />
        </View>
        {goToContent === null ? null : (
          // A new List at each open, so Go to starts at the top.
          <View style={StyleSheet.absoluteFill} testID="go-to-list">
            <Host style={styles.fill} matchContents={false}>
              <VStack spacing={0} modifiers={[...swiftUIColors, noTopInset]}>
                <NoticeForm modifiers={[scrollContentBackground('hidden')]}>{goToContent}</NoticeForm>
              </VStack>
            </Host>
          </View>
        )}
        </View>
      </NoticeLayer>
    </HeaderBand>
  );
}

/** The segmented control of the tabs, below the Banner. */
function TabPicker({ tabs, shown, onSelect, modifiers }: {
  tabs: readonly HostScreenTab[];
  shown: HostScreenTab;
  onSelect: (tab: HostScreenTab) => void;
  modifiers: ComponentProps<typeof VStack>['modifiers'];
}) {
  const inset = useNoticeInset();
  return (
    <Host matchContents={{ vertical: true }}>
      <VStack modifiers={[...(modifiers ?? []), padding({ top: inset })]}>
        <Picker
          selection={shown}
          onSelectionChange={onSelect}
          modifiers={[pickerStyle('segmented'), accessibilityLabel('Host Screen view'), padding({ horizontal: 16, vertical: 8 })]}>
          {tabs.map((each) => <Text key={each} modifiers={[tag(each)]}>{TAB_NAMES[each]}</Text>)}
        </Picker>
      </VStack>
    </Host>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
