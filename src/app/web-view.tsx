import { HostKeyQuestion } from '@/components/host-key-question';
import { useReopenHere } from '@/hooks/use-host-entry';
import { Stack, useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NativeStackNavigationProp } from 'expo-router/native-stack';
import type { ParamListBase } from 'expo-router/react-navigation';

import { findLivePage, phoneTabKey, type PageKey } from '@/browser/live-pages';
import { LivePageHost, useLivePages, useLivePageState } from '@/browser/live-pages-context';
import { matchKey } from '@/browser/match-key';
import { pageCover, placeTabRoute } from '@/browser/place-tab-route';
import { ConnectionScreen } from '@/components/connection-screen';
import { UnavailableView } from '@/components/unavailable-view';
import { NoticeLayer } from '@/components/notice-layer';
import { PageStatusTitle } from '@/components/page-status-title';
import { pageOptionsMenu } from '@/components/page-options-menu';
import { EdgeDrawer, useEdgeSwitcher } from '@/components/edge-drawer';
import { EdgeGrip } from '@/components/edge-grip';
import { HeaderBand } from '@/components/header-band';
import { useScreenKeyboardShortcuts } from '@/keyboard/key-commands';
import { headerSessionName } from '@/domain/topic-windows';
import { HeaderTitleButton, type HeaderTitle } from '@/components/terminal-header';
import { TitleSheet } from '@/components/title-sheet';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { coverOf } from '@/domain/cover';
import { noticesOf } from '@/domain/screen-notice';
import type { OnScreen } from '@/domain/destinations';
import type { TabToOpen } from '@/domain/window-pages';
import { useCoverAction, useGoHome } from '@/hooks/use-cover-action';
import { useLeftWriteNotices } from '@/hooks/left-writes';
import { useHostName } from '@/hooks/use-host-name';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { useLaunchDeadline, useRouteSession, type RouteSession } from '@/hooks/use-route-session';
import { useTitleSheet } from '@/hooks/use-title-sheet';
import { describeError } from '@/lib/describe-error';
import { NO_GRIP_ACTIONS, type GripActionRuns } from '@/lib/grip-actions';
import { deviceHostStore } from '@/storage/device-store';
import { useBackName } from '@/navigation/use-back-name';
import { useSettings } from '@/settings/settings-context';
import { placeOwner, type PlaceOwner, type PlaceTab } from '@/storage/records';
import type { Attach } from '@/tmux/attach';
import { useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import { tabId, type TabId } from '@/domain/window-tabs';
import { systemClock } from '@/lib/clock';

const say = speakingAs(deviceLog(), 'browser');

function retryPath(url: string): string {
  try { return new URL(url).pathname; } catch { return url; }
}

interface ShownPage {
  /** The Window's Tab, or null for a link that a tap opened: the Window gets its Tab from the record. */
  tab: TabId | null;
  /** The link the Phone Tab opened from. */
  url: string;
  /** The id of the Window whose Phone Tab this is. */
  window: string;
  /** What a new Live Page loads: the link, or the page a restore goes back to. */
  page: string;
  scrollY: number;
  title: string;
  /** Whose Live Page it is: the owner the Attach held when the Tab was shown. */
  of: { hostId: string; owner: PlaceOwner } | null;
}

/** The key of the Live Page that the shown page is, once it has an owner. */
function keyOf(shown: ShownPage): PageKey | null {
  return shown.of ? { ...shown.of, tab: shown.tab, url: shown.url, window: shown.window } : null;
}

/** The owner whose Live Page a Tab opened in an Attach now goes to. */
function ownerOf(attach: Attach | null): ShownPage['of'] {
  if (!attach) return null;
  const { topic, sessionName } = attach.state();
  return { hostId: attach.hostId, owner: placeOwner(topic?.id ?? null, sessionName) };
}

/**
 * One Phone Tab's page, loaded on the phone.
 *
 * The page is loaded again on the phone, from its address: the phone shows
 * what the address serves, and not the Tab on the Host, so a form filled in on
 * the Mac is empty here. The Attach stays up under it, so the Terminal Screen
 * finds the Session as it was. See ADR 0007.
 *
 * The page is a Live Page of the Tab's owner, which outlives this screen: Back,
 * a pick in the Title Sheet or another Tab hides it, and opening it again finds
 * it as it was left, a form half filled in included. Close Page releases it.
 * See ADR 0033.
 *
 * It has the Terminal Header's title and the same Title Sheet. While it is on
 * top, the Attach keeps its Tab in the Place of its Topic, or of its Session
 * when it holds no Topic. It stands in the Terminal Screen's place, over
 * Home: Back and the swipe from the edge go there and leave the Tab in
 * the Place, so opening the Topic or Session again opens the page again, and a
 * pick in the Title Sheet puts the Terminal Screen back. See ADR 0020.
 */
export default function WebViewScreen() {
  const params = useLocalSearchParams<{ url: string; window: string; tab?: string; title?: string; page?: string; scrollY?: string } & RouteSession>();
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  useBackName();
  const focused = useIsFocused();
  const { appearance, palette, settings } = useSettings();
  const attach = useCurrentAttach();
  const state = useAttachState(attach);
  // A cold start whose Place has a Tab opens here, with no Terminal Screen
  // first. The Session reconnect runs here even when the page loads directly.
  const [coldStart] = useState(() => (params.reconnect ? { hostId: params.hostId, session: params.session, topicId: params.topicId, reconnect: params.reconnect } : null));
  const opening = useRouteSession(coldStart, 'page', say);
  const kept = useLivePages();
  const { raise, notices: raised } = useRaisedNotices('web-view');
  const [shown, setShown] = useState<ShownPage>(() => ({
    tab: params.tab ? tabId(params.tab) : null,
    url: params.url,
    window: params.window,
    page: params.page || params.url,
    scrollY: Number(params.scrollY) || 0,
    title: params.title ?? '',
    // A cold start's page is its Last Place's, before any Attach holds it.
    of: coldStart?.hostId && coldStart.session
      ? { hostId: coldStart.hostId, owner: placeOwner(coldStart.topicId ?? null, coldStart.session) }
      : ownerOf(attach),
  }));
  // The page opens once for each Tab shown, before the first paint. A page
  // released after that is not opened again: the screen leaves (see below).
  const livePages = useSyncExternalStore(kept.pages.subscribe, kept.pages.all);
  const openedFor = useRef<ShownPage | null>(null);
  useLayoutEffect(() => {
    const key = keyOf(shown);
    if (!key) return;
    kept.pages.open(key, { page: shown.page, scrollY: shown.scrollY });
    openedFor.current = shown;
  }, [kept, shown]);
  const shownKey = keyOf(shown);
  // Opening the same page again gives it a new Tab id. Its WebView stays mounted.
  const [reopening, setReopening] = useState<{ shown: ShownPage; id: number; status: 'opening' | 'failed' | 'opened' } | null>(null);
  const reopened = reopening?.shown === shown ? reopening : null;
  const page = (reopened && livePages.find((each) => each.id === reopened.id))
    ?? (shownKey ? findLivePage(livePages, shownKey) : null);
  const view = page ? kept.view(page.id) : null;
  const pageId = page?.id;
  const { title, failure, hasContent, progress, reloading, retrying, page: livePage } = useLivePageState(view);

  useLayoutEffect(() => pageId === undefined ? undefined : kept.pages.show(pageId), [kept, pageId]);
  const pending = useRef(new Set<number>());
  const openAgain = () => {
    if (!page?.closedOnHost || pending.current.has(page.id)) return;
    const id = page.id;
    pending.current.add(id);
    setReopening({ shown, id, status: 'opening' });
    const minimum = new Promise<void>((resolve) => systemClock.after(1000, resolve));
    const finish = async (status: 'opened' | 'failed') => {
      await minimum;
      pending.current.delete(id);
      setReopening((last) => last?.id === id ? { shown, id, status } : last);
    };
    void kept.sync.openAgain(id).then(() => finish('opened'), () => finish('failed'));
  };
  const closedLine = reopened?.status === 'opening' ? 'Opening…'
    : !page?.closedOnHost ? null
      : reopened?.status === 'failed' ? 'Not opened · Try again' : 'Closed · Open again';

  // The Attach's token for this Tab. Back keeps the Tab in the Place; a pick
  // that leaves the page (see `leaving`) gives the token back, which clears the
  // Tab from the Place, unless the owner changed first.
  const leaving = useRef(false);
  useEffect(() => {
    // The Window's id for the Tab can come while the page shows, so the page is read again at each use.
    const live = () => kept.pages.all().find((each) => each.id === pageId);
    const page = live();
    if (!attach || !page || !view) return;
    let told = view.where();
    const mine = attach.showTab({ url: page.url, window: page.window, ...told });
    // A Phone Tab is kept on disk, with its title and where it was left, until
    // its Tab is closed (ADR 0107). A page released since is not kept.
    const keep = (where: typeof told) => {
      const now = live();
      if (!now || now.closedOnHost) return;
      deviceHostStore().rememberPhoneTab({
        id: now.tab, hostId: page.hostId, owner: page.owner, window: page.window, url: page.url, ...where, title: view.title(), at: new Date(systemClock.now()).toISOString(),
      }).catch((error: unknown) => say(`could not keep the Phone Tab ${page.url}: ${describeError(error)}`));
    };
    // The title the phone sees stays for its page, by its address and by the
    // page it shows now, for the rows that name it (ADR 0068).
    let titled = '';
    const rememberTitle = () => {
      const now = view.title();
      if (now === '' || now === titled) return;
      titled = now;
      deviceHostStore().rememberPageTitle(page.hostId, [matchKey(page.url), matchKey(view.where().page)], now)
        .catch((error: unknown) => say(`could not keep the title of ${page.url}: ${describeError(error)}`));
    };
    keep(told);
    rememberTitle();
    const stop = view.subscribe(() => {
      rememberTitle();
      const where = view.where();
      if (where.page === told.page && where.scrollY === told.scrollY) return;
      told = where;
      attach.updateTab(mine, where);
    });
    return () => {
      stop();
      keep(view.where());
      if (leaving.current || !live() || live()?.closedOnHost) {
        attach.leaveTab(mine);
      } else {
        attach.updateTab(mine, view.where());
        say('Back: to Home, and the Live Page waits');
      }
    };
  }, [attach, pageId, view, kept]);

  // The page sits right over Home, in the Terminal Screen's place, so Back
  // and the swipe from the edge are the stack's own and go to Home, and the
  // Place keeps the page. A pick in the Title Sheet gives the
  // place back to the Terminal Screen.
  const hostId = attach?.hostId ?? coldStart?.hostId;
  const [release, setRelease] = useState<(() => void) | null>(null);
  const leave = useCallback(() => {
    if (leaving.current || !navigation.isFocused()) return false;
    leaving.current = true;
    setRelease(() => () => router.replace('/terminal'));
    return true;
  }, [navigation, router]);
  useEffect(() => release?.(), [release]);

  /** Close Page: the Pane under it, and the page released, its form with it. */
  const closePage = useCallback(() => {
    if (!page || !leave()) return;
    if (page.closedOnHost || page.ownerGone) return;
    const title = view?.title() || page.url;
    kept.sync.close(page.hostId, [{ window: page.window, id: page.tab, phone: phoneTabKey(page), title }]);
  }, [page, view, leave, kept]);

  // A page released under this screen, as when its Topic closed on the Mac,
  // has nothing to show: the Terminal Screen takes its place. The store is
  // read here and not the render's `page`, which a render opened no page for.
  useEffect(() => {
    const key = keyOf(shown);
    if (key && openedFor.current === shown && !kept.pages.find(key) && !kept.pages.all().some((each) => each.id === reopened?.id)) leave();
  }, [kept, livePages, shown, leave, reopened]);

  // Another Tab of the Title Sheet: its own Live Page. This one waits.
  const showTab = useCallback(({ tab, url, window, title, at }: TabToOpen) => {
    setShown({ tab, url, window, page: at?.page ?? url, scrollY: at?.scrollY ?? 0, title, of: ownerOf(attach) });
  }, [attach]);
  /**
   * A pick in the Title Sheet. A Topic or Session whose Place has a Tab shows that
   * page in place of this one, in one move; any other pick puts the Terminal
   * Screen back in this one's place.
   */
  const moved = useCallback((tab: PlaceTab | null) => {
    if (!tab) {
      leave();
      return;
    }
    if (leaving.current) return;
    leaving.current = true;
    setRelease(() => () => router.replace(placeTabRoute(tab)));
  }, [leave, router]);
  const onScreen = useMemo((): OnScreen => ({ kind: 'tab', url: shown.url }), [shown.url]);
  const chooser = useTitleSheet({ attach, state, hostId, onOpenTab: showTab, onMoved: moved,
    onScreen });
  const switcher = useEdgeSwitcher(chooser.drawer, chooser.openDrawer);
  const goHome = useGoHome(hostId);
  /**
   * The Grip actions this screen runs. The page has no Pane, Composer or
   * Options of its own, so those slots are dimmed and keep their places.
   */
  const gripActions: GripActionRuns = {
    ...NO_GRIP_ACTIONS,
    'go-to': hostId ? () => router.push({ pathname: '/go-to', params: { hostId } }) : undefined,
    'title-sheet': chooser.openTitleSheet,
    home: goHome,
  };

  // A new Attach, or a Topic that the Attach went to from elsewhere, is
  // somewhere else: the Terminal Screen shows it. A Topic picked in this
  // screen's Title Sheet waits for the pick, which says where to go. A cold
  // start's page arrives with no Attach, and the first one is its own.
  const topicId = state?.topic?.id ?? null;
  const [arrivedIn, setArrivedIn] = useState(() => (coldStart ? null : { attach, topicId }));
  if (arrivedIn === null && attach) setArrivedIn({ attach, topicId });
  const openingTopic = chooser.openingTopic;
  useEffect(() => {
    if (arrivedIn && focused && !openingTopic && (attach !== arrivedIn.attach || topicId !== arrivedIn.topicId)) leave();
  }, [focused, openingTopic, attach, topicId, arrivedIn, leave]);

  // The cold start's Connection Screen, until its Attach is attached. The
  // page counts as the Attach's first paint: after it, a wait or a failure
  // leaves the page as it is, as on a page opened from Home.
  const [pageShownFor, setPageShownFor] = useState<Attach | null>(null);
  if (attach && attach !== pageShownFor && state?.typing.kind === 'open') setPageShownFor(attach);
  const place = {
    hostName: attach?.hostName ?? opening.hostName,
    session: state?.sessionName ?? opening.session,
  };
  const sessionCover = coverOf({
    missing: opening.missing,
    lookup: opening.lookup,
    attach: state ? { typing: state.typing, step: state.step, paintedOnce: attach === pageShownFor } : null,
    place,
  });
  const runCoverAction = useCoverAction({ opening, attach, hostId, chooseSession: chooser.chooseSession, say });

  const launching = useLaunchDeadline(params.launchUntil, !!attach && pageShownFor === attach, hostId, opening);
  const cover = coldStart ? pageCover(shown.page, sessionCover) : sessionCover;
  const hostName = useHostName(hostId);
  const settled = useReopenHere(hostId, state?.topic);
  const pageTitle = title || shown.title || shown.page;
  const headerTitle = useMemo((): HeaderTitle | null => {
    if (!state) return null;
    const notice = chooser.pickNotice;
    return chooser.topic
      ? { notice, kind: 'topic', topic: chooser.topic.label, program: `🌐 ${pageTitle}`, session: headerSessionName(chooser.topic, state.sessionName, chooser.topicWindows) }
      : { notice, kind: 'session', session: state.sessionName, program: pageTitle };
  }, [state, chooser.topic, chooser.topicWindows, pageTitle, chooser.pickNotice]);

  const reload = useCallback(() => view?.reload(), [view]);
  // ⌘W does what a Window pick does: the Pane, and the page waits loaded.
  // No key closes the page; Close Page is only ever a deliberate tap.
  useScreenKeyboardShortcuts(useMemo(() => ({ 'leave-page': leave, 'reload-page': reload }), [leave, reload]));

  const leftWrites = useLeftWriteNotices();

  return (
    <HeaderBand color={palette.background}>
      <Stack.Screen options={{ title: pageTitle, headerShown: !launching }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="arrow.clockwise" accessibilityLabel="Reload" onPress={reload} />
        {pageOptionsMenu({ url: livePage || shown.page, raise, openSettings: () => router.push('/settings') })}
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close Page" onPress={closePage} />
      </Stack.Toolbar>
      {settled ? (
        <PageStatusTitle title={pageTitle} {...settled} onTitle={chooser.openTitleSheet} />
      ) : closedLine ? (
        <PageStatusTitle title={pageTitle} text={closedLine} onTitle={chooser.openTitleSheet}
          tone={reopened?.status === 'opening' ? 'busy' : reopened?.status === 'failed' ? 'problem' : 'info'}
          onPress={reopened?.status === 'opening' ? undefined : openAgain} />
      ) : failure?.kind === 'stopped' || reloading ? (
        <PageStatusTitle
          title={pageTitle}
          onTitle={chooser.openTitleSheet}
          tone={reloading ? 'busy' : 'problem'}
          text={reloading ? 'Reloading…' : 'The page stopped · Reload'}
          onPress={reloading ? undefined : reload}
        />
      ) : hasContent && (failure || retrying) ? (
        <PageStatusTitle
          title={pageTitle}
          onTitle={chooser.openTitleSheet}
          tone={retrying ? 'busy' : 'problem'}
          text={retrying ? `Opening ${retryPath(retrying)}…` : 'Not opened · Try again'}
          onPress={retrying ? undefined : view?.tryAgain}
        />
      ) : headerTitle === null ? null : (
        <HeaderTitleButton
          title={headerTitle}
          hostName={hostName}
          colors={{ foreground: palette.toolbarTint, dim: palette.secondaryLabel }}
          onTitle={chooser.openTitleSheet}
          testID="web-view-title"
          detailTestID="page-title"
        />
      )}
      {/* The Events of the Title Sheet and the Edge Drawer, which have no sheet open to say them. */}
      <NoticeLayer notices={noticesOf(...chooser.notices, ...raised, ...leftWrites)}>
        {page ? <LivePageHost id={page.id} /> : <View style={styles.fill} />}
        {progress !== null && (
          <View
            testID="page-progress"
            accessibilityRole="progressbar"
            accessibilityLabel="Loading page"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
            pointerEvents="none"
            style={{ position: 'absolute', top: 0, left: 0, height: 2, width: `${progress * 100}%`, backgroundColor: palette.controlAccent }}
          />
        )}
        {failure?.kind !== 'load' || hasContent || reloading ? null : (
          <UnavailableView
            lead={{ kind: 'failure', symbol: 'exclamationmark.triangle' }}
            title="Could not open the page"
            subtitle={failure.url}
            description={failure.reason}
            actions={[{ label: retrying ? 'Opening…' : 'Try again', onPress: () => view?.tryAgain() }]}
            background={palette.background}
            accent={palette.controlAccent}
            appearance={appearance}
          />
        )}
        {(!coldStart || cover.kind === 'content') && <HostKeyQuestion cover={cover} host={place.hostName}
          fingerprint={opening.lookup?.kind === 'failed' && opening.lookup.step === 'checking-host-key' ? opening.lookup.fingerprint : state?.fingerprint} onAction={runCoverAction} />}
      </NoticeLayer>
      <EdgeGrip
        enabled={!chooser.sheet.isPresented && cover.kind !== 'connection-screen'}
        actions={gripActions}
        {...switcher.grip}
      />
      <EdgeDrawer {...switcher.drawer} hostName={hostName} />
      <ConnectionScreen
        fingerprint={opening.lookup?.kind === 'failed' && opening.lookup.step === 'checking-host-key' ? opening.lookup.fingerprint : state?.fingerprint}
        hostId={hostId}
        link={state?.link}
        interrupt={launching}
        cover={launching ? { kind: 'connection-screen', title: '', failure: null, actions: ['go-home'] }
          : coldStart && cover.kind === 'connection-screen' ? cover : null}
        place={opening.missing === null && place.hostName !== '' ? place : null}
        palette={palette}
        appearance={appearance}
        onAction={runCoverAction}
      />
      <TitleSheet {...chooser.sheet} hostName={hostName} />
    </HeaderBand>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
