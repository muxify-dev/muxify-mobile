import { LaunchPlace } from '@/components/home-host-feed';
import { systemClock } from '@/lib/clock';
import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import {
  Button,
  Form,
  Host,
  Image,
  LazyVStack,
  ScrollView,
  Spacer,
  useNativeState,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  buttonStyle,
  controlSize,
  environment,
  font,
  foregroundColor,
  frame,
  ignoreSafeArea,
  onGeometryChange,
  multilineTextAlignment,
  padding,
  refreshable,
  scrollContentBackground,
  scrollPosition,
  scrollTargetLayout,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { reachability } from '@/browser/tabs';
import { coldStartRoute, placeTabRoute } from '@/browser/place-tab-route';
import { HomeGoToGroup, type HomeGoToField } from '@/components/home-go-to';
import { HostRow } from '@/components/host-row';
import { activeGroup, nextHighlight, type GroupRows } from '@/domain/home-go-to';
import { HomeBoard, ONE_LIST_ID } from '@/components/home-board';
import { HomeSessions, SESSIONS_LIST_ID } from '@/components/home-sessions';
import { describeSectionRow, refreshSectionRow } from '@/components/home-section-rows';
import { NoticeLayer } from '@/components/notice-layer';
import { useLastOpened } from '@/hooks/use-last-opened';
import { useLeftWriteNotices } from '@/hooks/left-writes';
import { safeAreaPadding } from '@/components/safe-area-padding';
import { TabPicker } from '@/components/tab-picker';
import { DENSE_ROW_TEXT } from '@/components/tappable-row';
import { TabSwipe } from '@/components/tab-swipe';
import type { Appearance } from '@/constants/app-theme';
import { useSettings } from '@/settings/settings-context';
import { readDevHost } from '@/dev/dev-host';
import { placeOfLastPlace, placeToReconnect } from '@/domain/reconnect';
import type { GoToMode } from '@/domain/go-to';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import type { GoTo } from '@/hooks/use-go-to';
import { RowHoldProvider, useListTouch, useRowHold } from '@/hooks/use-touch-hold';
import { useScreenKeyboardShortcuts } from '@/keyboard/key-commands';
import { deviceSettingsStore } from '@/settings/device-settings';
import { deviceHostStore } from '@/storage/device-store';
import { hostNamings } from '@/domain/host-mark';
import { enabledHosts, shownHosts, type Host as HostRecord, type PlaceTab } from '@/storage/records';

/**
 * Whether this run of the app has looked for a Last Place yet. Module state
 * lives as long as the JavaScript does, so it is false only on a cold start: a
 * start from the background finds it true and stays where it was.
 */
let coldStartChecked = false;

export default function HomeScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { settings, update, appearance, palette, saveNotice } = useSettings();
  const lastOpened = useLastOpened();
  // The ends of writes whose sheet you closed, as Events.
  const leftWrites = useLeftWriteNotices();
  const [hosts, setHosts] = useState<HostRecord[] | null>(null);
  const [hiddenHosts, setHiddenHosts] = useState<HostRecord[]>([]);
  /** Hosts saved, on or off: tells "no Hosts yet" from "all of them are off". */
  const [savedCount, setSavedCount] = useState(0);
  /** What each Host's section says of its own actions, for the one NoticeLayer. */
  const [hostNotices, setHostNotices] = useState<Readonly<Record<string, readonly ScreenNotice[]>>>({});
  /** The card that the Board's user moves: the bar's title says it, as no row of the list does (ADR 0087). */
  const [movingTitle, setMovingTitle] = useState<string | null>(null);

  useEffect(() => {
    if (coldStartChecked) return;
    coldStartChecked = true;
    const deadline = systemClock.now() + 2000;
    if (!navigation.isFocused()) return;
    void (async () => {
      const [saved, records] = await Promise.all([
        deviceSettingsStore().load(),
        deviceHostStore().load(),
      ]);
      const place = placeToReconnect(saved, records);
      if (!place || !navigation.isFocused()) return;
      // The Terminal Screen or the Web View goes over Home, as if tapped to from it.
      const next = coldStartRoute(place, placeOfLastPlace(records, place)?.tab ?? null);
      if (next.pathname === '/web-view' && reachability(next.params.page) === 'public') {
        router.push(next);
      } else if (systemClock.now() < deadline) {
        router.push({ ...next, params: { ...next.params, launchUntil: String(deadline) } });
      }
    })();
  }, [router, navigation]);

  // Goes up when the Sessions settle by activity anew (ADR 0085): a pull to refresh, and Home back in focus with its Hosts read again.
  const [settles, setSettles] = useState(0);
  const pull = useCallback(async () => setSettles((count) => count + 1), []);
  const reload = useCallback(async () => {
    const records = await deviceHostStore().load();
    setHosts(shownHosts(records));
    setHiddenHosts(enabledHosts(records).filter((host) => host.hidden === true));
    setSavedCount(records.hosts.length);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload().then(pull);
    }, [reload, pull]),
  );

  const setNotices = useCallback((hostId: string, notices: readonly ScreenNotice[]) => {
    setHostNotices((had) => {
      const before = had[hostId] ?? [];
      return before.length === notices.length && before.every((notice, at) => notice === notices[at]) ? had : { ...had, [hostId]: notices };
    });
  }, []);

  // Go to in the bar searches every open Host, one group for each (`HomeGoToGroup`).
  const search = useRef<SearchBarCommands>(null);
  const [goTo, setGoTo] = useState<HomeGoToField & { only: string | null }>({ mode: null, query: '', only: null });
  const groups = useRef(new Map<string, GoTo>());
  /** The group that the List Keys moved to; null for the first group with rows. */
  const [chosen, setChosen] = useState<string | null>(null);
  /** Each group's rows, which Home draws the highlight by. `groups` holds the Go tos that the keys call. */
  const [groupRows, setGroupRows] = useState<ReadonlyMap<string, GroupRows>>(new Map());
  const onGoTo = useCallback((hostId: string, go: GoTo | null) => {
    if (go === null) groups.current.delete(hostId);
    else groups.current.set(hostId, go);
    setGroupRows((had) => {
      const before = had.get(hostId);
      if (go === null ? before === undefined : before?.total === go.rows.total && before.onShow === go.rows.onShow) return had;
      const next = new Map(had);
      if (go === null) next.delete(hostId);
      else next.set(hostId, { total: go.rows.total, onShow: go.rows.onShow });
      return next;
    });
  }, []);
  const endField = useMemo(() => ({
    // The bar's own Cancel ends its search itself, so Home ends it only for a pick or an Escape.
    end: () => search.current?.cancelSearch(),
  }), []);
  const openGoTo = (mode: GoToMode, only: string | null = null) =>
    setGoTo((had) => (had.mode === null ? { mode, query: '', only } : had));
  const resetGoTo = useCallback(() => {
    setGoTo({ mode: null, query: '', only: null });
    setChosen(null);
  }, []);
  const closeGoTo = () => {
    search.current?.cancelSearch();
    resetGoTo();
  };
  // A pick: a Place with a Tab opens the page, in the Terminal Screen's place.
  const entered = useCallback((tab: PlaceTab | null) => {
    resetGoTo();
    router.push(tab ? placeTabRoute(tab) : '/terminal');
  }, [router, resetGoTo]);

  /** Go Home from a Host's screen: Home scrolls to that Host's header. */
  const { toHost, openingTopic, openingSession } = useLocalSearchParams<{ toHost?: string; openingTopic?: string; openingSession?: string }>();
  const [launch, setLaunch] = useState<{ hostId: string; topic?: string; session: string } | null>(null);
  if (toHost && openingSession && (launch?.hostId !== toHost || launch.session !== openingSession || launch.topic !== openingTopic)) {
    setLaunch({ hostId: toHost, topic: openingTopic, session: openingSession });
  }
  const scrolledTo = useNativeState<string | null>(null);
  const listTouch = useListTouch();
  const rowHold = useRowHold(refreshSectionRow, describeSectionRow, useMemo(() => [ONE_LIST_ID, SESSIONS_LIST_ID, ...(hosts ?? []).map((host) => host.id)], [hosts]), listTouch.touching);
  /** The user's pull: the order that waits behind Show applies, for every Host (ADR 0083), and the Sessions settle by activity anew. */
  const refresh = useCallback(async () => {
    rowHold.show();
    await pull();
  }, [rowHold, pull]);
  const view = settings.homeTab ?? 'board';
  const namings = useMemo(() => (hosts === null ? null : hostNamings(hosts)), [hosts]);
  // The list runs under the bar, and the stack's scroll edge effect keeps the bar's items readable over it.
  const barHeight = useHeaderHeight();
  // The part of the scroll view's frame below the bar, which the order wait compares the rows' frames to (ADR 0083).
  const scrollFrame = useMemo(
    () => onGeometryChange(({ y, height }) => {
      if (rowHold.viewport?.container({ y: y + barHeight, height: height - barHeight })) rowHold.scrolled();
    }),
    [rowHold, barHeight],
  );
  // Leaving a view applies what waits: it is drawn fresh when the user comes back.
  useEffect(() => {
    rowHold.leave(view === 'board' ? 'sessions' : 'board');
  }, [view, rowHold]);
  const scrolledToCard = useCallback((rowId: string | null) => {
    if (rowId !== null) {
      scrolledTo.set(rowId);
      rowHold.scrolled();
    }
    router.setParams({ toHost: undefined, openingSession: undefined, openingTopic: undefined });
  }, [router, scrolledTo, rowHold]);
  const hide = useCallback((hostId: string, hidden: boolean) => {
    void deviceHostStore().setHostHidden(hostId, hidden).then(reload);
  }, [reload]);
  /** ＋ and ⌘N start on the first shown Host, and the Host row picks another one (ADR 0112). */
  const newTopic = () => {
    const first = hosts?.[0];
    if (first) router.push({ pathname: '/new-topic', params: { hostId: first.id } });
  };
  const newSessionAtFolder = () => {
    const first = hosts?.[0];
    if (!first) return;
    openGoTo('paths', first.id);
    search.current?.focus();
  };

  const setGoToNotices = useCallback((hostId: string, notices: readonly ScreenNotice[]) => setNotices(goToKey(hostId), notices), [setNotices]);

  const goToHosts = (hosts ?? []).filter((host) => goTo.only === null || host.id === goTo.only);
  const order = goToHosts.map((host) => host.id);
  const active = goTo.mode === null ? null : activeGroup(order, groupRows, chosen);
  const moveHighlight = (step: 1 | -1) => {
    if (active === null) return;
    const next = nextHighlight(order, groupRows, active, step);
    groups.current.get(next.hostId)?.highlight(next.row);
    setChosen(next.hostId);
  };
  const activeGo = () => (active === null ? undefined : groups.current.get(active));
  const listed = hosts !== null && hosts.length > 0;
  useScreenKeyboardShortcuts({
    ...(listed ? { 'go-to': () => search.current?.focus(), 'new-topic': newTopic } : {}),
    ...(listed && goTo.mode === null ? { 'switch-tab': () => update({ homeTab: view === 'board' ? 'sessions' : 'board' }) } : {}),
    ...(goTo.mode === null ? {} : {
      'list-up': () => moveHighlight(-1),
      'list-down': () => moveHighlight(1),
      'list-pick': () => activeGo()?.keys['list-pick']?.(),
      'new-session-here': () => activeGo()?.keys['new-session-here']?.(),
      'list-close': closeGoTo,
    }),
  });


  const swiftUIColors = [
    // See settings.tsx: SwiftUI follows the phone, not the app.
    environment('colorScheme', appearance),
    background(palette.background),
    tint(palette.controlAccent),
  ];
  // A SwiftUI Host keeps an old top inset when it moves, or when Go to has
  // changed the bar: each Host ignores its top inset, and a list that runs
  // under the bar takes the bar's height from React Native.
  const noTopInset = ignoreSafeArea({ regions: 'container', edges: 'top' });
  const underBar = safeAreaPadding({ top: barHeight });

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: movingTitle === null ? 'Hosts' : `Moving ${movingTitle}` }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="gearshape" accessibilityLabel="Settings" onPress={() => router.push('/settings')} />
      </Stack.Toolbar>
      {listed ? (
        <>
          <Stack.SearchBar
            ref={search}
            placeholder={goTo.mode === 'paths' ? 'New Session at a folder' : 'Go to'}
            autoCapitalize="none"
            onFocus={() => openGoTo('all')}
            onChangeText={(event) => {
              const query = event.nativeEvent.text ?? '';
              // iOS empties a search field after its Cancel. That is not a search: Go to is closed.
              setGoTo((had) => (had.mode === null ? had : { ...had, query }));
              setChosen(null);
            }}
            onSearchButtonPress={() => activeGo()?.submit()}
            onCancelButtonPress={resetGoTo}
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

      {hosts === null ? null : hosts.length === 0 && savedCount > 0 ? (
        <AllOffState appearance={appearance} palette={palette} onOpenSettings={() => router.push('/settings')} />
      ) : hosts.length === 0 && hiddenHosts.length > 0 ? (
        <AllOffState appearance={appearance} palette={palette} onOpenSettings={() => hiddenHosts.forEach((host) => hide(host.id, false))} hidden />
      ) : hosts.length === 0 ? (
        <EmptyState
          appearance={appearance}
          palette={palette}
          onAddHost={() => router.push('/host-form')}
          onAddDevHost={() => void addDevHost(reload)}
        />
      ) : (
        <View style={styles.fill}>
          <Stack.Screen options={{ headerTransparent: true, headerStyle: { backgroundColor: 'transparent' } }} />
          <LaunchPlace.Provider value={launch}>
          {/* The form or card that started a write can be gone when its answer arrives. */}
          <NoticeLayer bannerTop={barHeight} notices={noticesOf(...hosts.flatMap((host) => [...hostNotices[host.id] ?? [], ...hostNotices[goToKey(host.id)] ?? []]), saveNotice, ...leftWrites)}>
            {/* Go to stands over the sections, which stay mounted under it: opening and closing Go to mounts no row. */}
            <RowHoldProvider value={rowHold}>
              <View style={styles.fill} {...listTouch.handlers} accessibilityElementsHidden={goTo.mode !== null} importantForAccessibility={goTo.mode === null ? 'auto' : 'no-hide-descendants'}>
                {/* A sideways drag on the control or the bar at the bottom changes the view. The other view is drawn only while one is on its way in. */}
                <TabSwipe
                  tabs={HOME_VIEWS}
                  tab={view}
                  enabled={goTo.mode === null}
                  onSwitch={(next) => update({ homeTab: next })}
                  renderTab={(each, shown) => {
                    const scroll = (
                      <ScrollView modifiers={[underBar, ...(each === view ? [scrollPosition(scrolledTo, { anchor: 'top' }), listTouch.scrollPhase, scrollFrame] : []), refreshable(refresh)]}>
                        <TabPicker
                          label="Home view"
                          tabs={HOME_VIEWS}
                          shown={shown}
                          onSelect={(next) => update({ homeTab: next })}
                        />
                        {/* Each row is a direct child with an id: the anchor and "scroll to a Host" land on them. */}
                        <LazyVStack spacing={0} alignment="leading" modifiers={[scrollTargetLayout()]}>
                          {/* The view on its way in says nothing of its own: the one on show says it. */}
                          {each === 'board' ? (
                            <HomeBoard
                              hosts={hosts}
                              hiddenHosts={hiddenHosts}
                              namings={namings}
                              lastOpened={lastOpened}
                              palette={palette}
                              holding={each === view}
                              toHost={view === 'board' ? toHost : undefined}
                              settles={settles}
                              onScrolled={scrolledToCard}
                              onNotices={each === view ? setNotices : ignoreNotices}
                              onHide={hide}
                              onMoving={setMovingTitle}
                            />
                          ) : (
                            <HomeSessions
                              hosts={hosts}
                              hiddenHosts={hiddenHosts}
                              namings={namings}
                              lastOpened={lastOpened}
                              palette={palette}
                              holding={each === view}
                              toHost={view === 'sessions' ? toHost : undefined}
                              settles={settles}
                              onScrolled={scrolledToCard}
                              onNotices={each === view ? setNotices : ignoreNotices}
                              onHide={hide}
                            />
                          )}
                        </LazyVStack>
                      </ScrollView>
                    );
                    return (
                      <Host style={styles.fill} matchContents={false}>
                        <VStack spacing={0} modifiers={[...swiftUIColors, noTopInset, DENSE_ROW_TEXT]}>
                          {scroll}
                        </VStack>
                      </Host>
                    );
                  }}
                />
              </View>
            </RowHoldProvider>
            {goTo.mode === null ? null : (
              // A new List at each open, so Go to starts at the top.
              <View style={StyleSheet.absoluteFill} testID="go-to-list">
                <Host style={styles.fill} matchContents={false}>
                  <VStack spacing={0} modifiers={[...swiftUIColors, noTopInset]}>
                    <Form modifiers={[underBar, scrollContentBackground('hidden')]}>
                      {/* New Session at a folder lists one Host's folders. */}
                      {goTo.only === null ? null : (
                        <HostRow hosts={hosts} picked={goTo.only} onPick={(only) => { setGoTo((had) => ({ ...had, only })); setChosen(null); }} palette={palette} />
                      )}
                      {goToHosts.map((host) => (
                        <HomeGoToGroup
                          key={host.id}
                          host={host}
                          field={goTo}
                          endField={endField}
                          active={host.id === active}
                          palette={palette}
                          onGoTo={onGoTo}
                          onNotices={setGoToNotices}
                          onEntered={entered}
                        />
                      ))}
                    </Form>
                  </VStack>
                </Host>
              </View>
            )}
          </NoticeLayer>
          </LaunchPlace.Provider>
        </View>
      )}
    </View>
  );
}

const HOME_VIEWS = ['board', 'sessions'] as const;

const ignoreNotices = () => {};

/** Where a Host's Go to group keeps its notices among Home's, beside the section's own. */
const goToKey = (hostId: string) => `${hostId}:go-to`;

/** Hosts are saved and every one is turned off: where to turn one on. */
function AllOffState({
  appearance,
  palette,
  onOpenSettings,
  hidden = false,
}: {
  appearance: 'light' | 'dark';
  palette: Appearance;
  onOpenSettings: () => void;
  hidden?: boolean;
}) {
  return (
    <Host style={styles.fill} matchContents={false}>
      <VStack
        spacing={0}
        modifiers={[
          environment('colorScheme', appearance),
          frame({ maxWidth: 3000, maxHeight: 3000 }),
        ]}>
        <Spacer />
        <Image systemName={hidden ? 'eye.slash' : 'power'} size={64} color={palette.secondaryLabel} />
        <Text modifiers={[font({ textStyle: 'title2', weight: 'bold' }), padding({ top: 16, bottom: 6 })]}>
          {hidden ? 'All Hosts are hidden' : 'All Hosts are off'}
        </Text>
        <Text
          modifiers={[
            font({ textStyle: 'body' }),
            foregroundColor(palette.secondaryLabel),
            multilineTextAlignment('center'),
            padding({ horizontal: 40, bottom: 24 }),
          ]}>
          {hidden ? 'Show them again to see their Topics here.' : 'Turn one on in Settings.'}
        </Text>
        <Button
          label={hidden ? 'Show Hosts' : 'Settings'}
          systemImage={hidden ? 'eye' : 'gearshape'}
          onPress={onOpenSettings}
          modifiers={[
            buttonStyle('glass'),
            controlSize('large'),
            font({ textStyle: 'headline' }),
            tint(palette.controlAccent),
            accessibilityLabel(hidden ? 'Show Hosts' : 'Open Settings'),
          ]}
        />
        <Spacer />
        <Spacer modifiers={[frame({ height: 48 })]} />
      </VStack>
    </Host>
  );
}

/** Nothing saved yet: what this app is for, and the one thing to do about it. */
function EmptyState({
  appearance,
  palette,
  onAddHost,
  onAddDevHost,
}: {
  appearance: 'light' | 'dark';
  palette: Appearance;
  onAddHost: () => void;
  onAddDevHost: () => void;
}) {
  return (
    <Host style={styles.fill} matchContents={false}>
      <VStack
        spacing={0}
        modifiers={[
          environment('colorScheme', appearance),
          frame({ maxWidth: 3000, maxHeight: 3000 }),
        ]}>
        <Spacer />

        <Image systemName="server.rack" size={64} color={palette.secondaryLabel} />

        <Text
          modifiers={[font({ textStyle: 'title2', weight: 'bold' }), padding({ top: 16, bottom: 6 })]}>
          No Hosts
        </Text>

        <Text
          modifiers={[
            font({ textStyle: 'body' }),
            foregroundColor(palette.secondaryLabel),
            multilineTextAlignment('center'),
            padding({ horizontal: 40, bottom: 24 }),
          ]}>
          Add an SSH Host to start using tmux Sessions from this phone.
        </Text>

        <Button
          label="Add Host"
          systemImage="plus"
          onPress={onAddHost}
          modifiers={[
            buttonStyle('glass'),
            // The system's own large control metrics, as remux has it: a pill
            // hand-padded to look right comes out three quarters the height of
            // one that asks for the size it wants.
            controlSize('large'),
            font({ textStyle: 'headline' }),
            tint(palette.controlAccent),
            accessibilityLabel('Add Host'),
          ]}
        />

        {readDevHost().ok ? (
          <Button
            label="Add dev Host from .env.local"
            onPress={onAddDevHost}
            modifiers={[
              buttonStyle('plain'),
              font({ textStyle: 'subheadline' }),
              foregroundColor(palette.secondaryLabel),
              padding({ top: 16 }),
              accessibilityLabel('Add dev Host'),
            ]}
          />
        ) : null}

        <Spacer />
        {/* The stack of Spacers leaves the block a little above centre, which
            is where the eye expects it when the top bar is the only chrome. */}
        <Spacer modifiers={[frame({ height: 48 })]} />
      </VStack>
    </Host>
  );
}

/**
 * Saves the Host described by .env.local, so a development machine can be
 * reached without typing a private key into a phone. It writes an ordinary
 * record through the ordinary store — everything after this is the same code
 * any Host uses.
 */
async function addDevHost(reload: () => Promise<void>): Promise<void> {
  const config = readDevHost();
  if (!config.ok) return;
  await deviceHostStore().saveHost({
    host: { displayName: 'Dev Host', address: config.host.address, port: config.host.port },
    identity: { username: config.host.username, kind: 'privateKey' },
    credential: config.host.privateKeyPem,
  });
  await reload();
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
