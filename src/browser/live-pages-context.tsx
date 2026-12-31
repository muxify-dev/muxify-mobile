import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Portal, PortalHost, PortalProvider } from 'react-native-teleport';
import { WebView } from 'react-native-webview';

import { deviceLog } from '@/diagnostics/device-log';
import { systemClock, type Timer } from '@/lib/clock';
import { speakingAs } from '@/diagnostics/log';
import { deviceHostStore } from '@/storage/device-store';
import type { PlaceTab } from '@/storage/records';
import { openTopics, sessionNamesHad, windowIdsHad } from '@/topics/environment';
import { useSettings } from '@/settings/settings-context';
import { appConnections } from '@/tmux/ssh-connection';

import { watchWebProxyPort } from './web-proxy';
import { createLivePages, type LivePage, type LivePages } from './live-pages';
import { tabEditsOf } from './tab-edits';
import { createTabSync, type PushedTabs, type TabSync } from './tab-sync';
import { pushedTabsByWindow } from './tabs';

const say = speakingAs(deviceLog(), 'browser');

/** How long the page rests before where it is goes into the Place. */
const SCROLL_SETTLE_MS = 400;

type Where = Pick<PlaceTab, 'page' | 'scrollY'>;

export type PageFailure = { kind: 'load' | 'stopped'; url: string; reason: string };

/** What the Web View that shows a Live Page reads of it, and asks of it. */
export interface LivePageView {
  /** The page's own title, empty until it has one. */
  title(): string;
  /** Why the last load failed; null while the page loads or shows. */
  failure(): PageFailure | null;
  hasContent(): boolean;
  progress(): number | null;
  reloading(): boolean;
  retrying(): string | null;
  tryAgain(): void;
  /** The page shown now and how far it is scrolled, for the Place. */
  where(): Where;
  /** Hears a new title or failure, a followed link, and a scroll that has come to rest. */
  subscribe(listener: () => void): () => void;
  reload(): void;
}

interface Kept {
  pages: LivePages;
  sync: TabSync;
  view(id: number): PageViewState;
}

const LivePagesContext = createContext<Kept | null>(null);

/** The name of the PortalHost that a Web View puts in its body to show the page. */
export function livePageHost(id: number): string {
  return `live-page-${id}`;
}

/**
 * Keeps every Live Page loaded while no screen shows it, so leaving a page
 * and coming back finds it as it was. See ADR 0033.
 *
 * Each page's WebView is rendered here, above the navigator, so that no
 * screen's unmount ends it. A Web View screen that shows the page has a
 * PortalHost of the page's name: react-native-teleport then moves the
 * native WKWebView into it, with no remount, and back here when that screen
 * goes. Here it sits under the navigator's screens, out of sight.
 *
 * The pages of a Topic or Session that a Host's Listing has no more are
 * released here too.
 */
export function LivePagesProvider({ children }: { children: ReactNode }) {
  const kept = useMemo<Kept>(() => {
    const pages = createLivePages(undefined, say);
    const views = new Map<number, PageViewState>();
    pages.subscribe(() => {
      const live = new Set(pages.all().map((page) => page.id));
      for (const id of views.keys()) if (!live.has(id)) views.delete(id);
    });
    const viewOf = (id: number) => {
      const known = views.get(id);
      if (known) return known;
      const page = pages.all().find((candidate) => candidate.id === id);
      // A released page gets a view that nothing keeps.
      const view = pageViewState(page?.start ?? { page: '', scrollY: 0 });
      if (page) {
        views.set(id, view);
        view.subscribe(() => sync.moved(id));
      }
      return view;
    };
    // What the Host said last, so an Undo is there while the link is down too.
    const reopening = new Set<string>();
    appConnections().subscribeListing((hostId) => {
      const server = appConnections().listing(hostId)?.server;
      if (server?.kind !== 'live') return;
      if (server.reopenTabs) reopening.add(hostId);
      else reopening.delete(hostId);
    });
    const sync = createTabSync({
      pages,
      shows(id) {
        const view = viewOf(id);
        return { ...view.where(), title: view.title(), failed: !view.hasContent() && view.failure() !== null };
      },
      store: deviceHostStore(),
      edits: tabEditsOf,
      pushed: pushedTabs,
      reopens: (hostId) => reopening.has(hostId),
      say,
    });
    return { pages, sync, view: viewOf };
  }, []);

  useEffect(() => appConnections().subscribeListing((hostId) => {
    const received = appConnections().listing(hostId)?.received;
    if (!received) return;
    kept.pages.prune(hostId, {
      topics: new Set(openTopics(received.snapshot).map((topic) => topic.id)),
      sessions: sessionNamesHad(received.snapshot),
      windows: windowIdsHad(received.snapshot),
    }, received.at);
  }), [kept]);

  // The Tabs change with a push, with the phone's own edits and with its records.
  useEffect(() => {
    const store = deviceHostStore();
    const watched = new Map<string, () => void>();
    const compare = (hostId: string) => {
      if (!watched.has(hostId)) watched.set(hostId, tabEditsOf(hostId).subscribe(() => kept.sync.compare(hostId)));
      kept.sync.compare(hostId);
    };
    const compareAll = () => {
      for (const hostId of new Set(store.pageRecords()?.phoneTabs.map((tab) => tab.hostId))) compare(hostId);
    };
    const stops = [appConnections().subscribeListing(compare), store.subscribePageRecords(compareAll)];
    compareAll();
    return () => { for (const stop of [...stops, ...watched.values()]) stop(); };
  }, [kept]);

  const pages = useSyncExternalStore(kept.pages.subscribe, kept.pages.all);

  return (
    <LivePagesContext.Provider value={kept}>
      <PortalProvider>
        <View style={styles.fill}>
          {/* A parked page is out of sight but still loaded: without this,
              VoiceOver reads it under the screen that is on top. A shown page
              is not hidden, because it moves into its Web View's PortalHost. */}
          <View
            style={StyleSheet.absoluteFill}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {pages.map((page) => (
              <KeptPage key={page.id} page={page} view={kept.view(page.id)} />
            ))}
          </View>
          {children}
        </View>
      </PortalProvider>
    </LivePagesContext.Provider>
  );
}

export function useLivePages(): { pages: LivePages; sync: TabSync; view(id: number): LivePageView } {
  const kept = useContext(LivePagesContext);
  if (!kept) throw new Error('No LivePagesProvider above this screen');
  return kept;
}

function pushedTabs(hostId: string): PushedTabs | null {
  const listing = appConnections().listing(hostId);
  if (listing?.server.kind !== 'live' || !listing.server.editTabs || !listing.received) return null;
  return { windows: pushedTabsByWindow(listing.received.snapshot, null), at: listing.received.at };
}

const NO_PAGE = { subscribe: () => () => {}, title: () => '', failure: () => null, hasContent: () => false, progress: () => null, reloading: () => false, retrying: () => null, where: () => ({ page: '' }) };

/** The title, the failure and the current address of the page a Web View shows ('' with no page). Re-renders when they change. */
export function useLivePageState(view: LivePageView | null) {
  const { subscribe, title, failure, hasContent, progress, reloading, retrying, where } = view ?? NO_PAGE;
  return {
    title: useSyncExternalStore(subscribe, title),
    progress: useSyncExternalStore(subscribe, progress),
    reloading: useSyncExternalStore(subscribe, reloading),
    failure: useSyncExternalStore(subscribe, failure),
    hasContent: useSyncExternalStore(subscribe, hasContent),
    retrying: useSyncExternalStore(subscribe, retrying),
    page: useSyncExternalStore(subscribe, () => where().page),
  };
}

/** Where a Web View screen shows the page: the WKWebView moves in here. */
export function LivePageHost({ id }: { id: number }) {
  return <PortalHost name={livePageHost(id)} style={styles.fill} />;
}

/** What the state of a page asks of its WebView. */
type BoundWebView = Pick<WebView, 'reload' | 'injectJavaScript'>;

interface PageViewState extends LivePageView {
  set(change: { title?: string; where?: Where }): void;
  stopped(): void;
  advanced(value: number): void;
  started(url: string): void;
  ended(reason?: string): void;
  /** Where the page is, without telling anyone: a scroll that has not come to rest. */
  move(where: Where): void;
  /** The ref of the page's WebView, which `reload` and the scroll back use. */
  bind(webView: BoundWebView | null): void;
  scrollTo(y: number): void;
}

function pageViewState(start: Where): PageViewState {
  let title = '';
  let failure: PageFailure | null = null;
  let content = false;
  let requested = start.page;
  let opening: string | null = null;
  let minimum: Timer | null = null;
  let progress: number | null = null;
  let reloading = false;
  let loading = false;
  let where = start;
  const listeners = new Set<() => void>();
  let webView: BoundWebView | null = null;
  function notify() {
    for (const listener of [...listeners]) listener();
  }
  function finish() {
    if (!loading && minimum === null) {
      opening = null;
      reloading = false;
    }
    notify();
  }
  function begin(url: string) {
    requested = url;
    opening = url;
    loading = true;
    minimum = systemClock.after(1000, () => {
      minimum = null;
      finish();
    });
    notify();
  }
  return {
    progress: () => progress,
    reloading: () => reloading,
    stopped() {
      systemClock.cancel(minimum);
      minimum = null;
      content = loading = false;
      progress = null;
      failure = { kind: 'stopped', url: where.page, reason: 'The page stopped' };
      finish();
    },
    advanced(value) {
      if (!loading) return;
      progress = Math.max(0.05, Math.min(1, value));
      notify();
    },
    hasContent: () => content,
    retrying: () => opening,
    started(url) {
      progress = 0.05;
      requested = url;
      loading = true;
      failure = null;
      notify();
    },
    ended(reason) {
      progress = null;
      loading = false;
      if (reason === undefined) content = true;
      failure = reason === undefined ? null : { kind: 'load', url: requested, reason };
      finish();
    },
    tryAgain() {
      if (!failure || opening || !webView) return;
      const { url } = failure;
      begin(url);
      // A reload after a failed link would replace the form with its initial values.
      if (content && /^https?:\/\//i.test(url)) webView.injectJavaScript(`window.location.assign(${JSON.stringify(url)}); true;`);
      else webView.reload();
    },
    title: () => title,
    failure: () => failure,
    where: () => where,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reload() {
      if (!webView || opening) return;
      reloading = true;
      failure = null;
      begin(where.page);
      webView.reload();
    },
    set(change) {
      if (change.title !== undefined) title = change.title;
      if (change.where !== undefined) where = change.where;
      notify();
    },
    move(next) {
      where = next;
    },
    bind(bound) {
      webView = bound;
    },
    scrollTo(y) {
      webView?.injectJavaScript(`window.scrollTo(0, ${y}); true;`);
    },
  };
}

/**
 * The proxy of the Host that its Web Views load through, `{ id, port }`;
 * null when the phone has none; undefined until it is known.
 */
function useWebProxy(hostId: string): { id: string; port: number } | null | undefined {
  const [proxy, setProxy] = useState<{ id: string; port: number } | null | undefined>(undefined);
  useEffect(
    () => watchWebProxyPort(hostId, (port) => setProxy((last) => port === null ? last ?? null : { id: hostId, port })),
    [hostId],
  );
  return proxy;
}

/**
 * One page's WebView, in the Web View that shows it or out of sight here.
 * A port change updates the Host’s data store. Keep the WebView and its form.
 */
function KeptPage({ page, view }: { page: LivePage; view: PageViewState }) {
  const proxy = useWebProxy(page.hostId);
  // Use the Host’s store even if its proxy cannot listen yet.
  if (proxy === undefined) return null;
  return <ProxiedPage page={page} view={view} proxy={proxy} />;
}

function ProxiedPage({ page, view, proxy }: { page: LivePage; view: PageViewState; proxy: { id: string; port: number } | null }) {
  const [start] = useState(() => view.where());
  const navigating = useRef(false);
  const scrolled = useRef(start.scrollY === 0);
  const settle = useRef<Timer | null>(null);
  useEffect(() => () => systemClock.cancel(settle.current), []);
  // WebKit paints a white canvas from the commit of a page to its first
  // layout, even in dark appearance. Until the first load ends, the WKWebView
  // is transparent (react-native-webview makes it not opaque for a colour
  // with alpha below 1), so the screen's background shows in that gap.
  const { palette } = useSettings();
  const [firstLoadEnded, setFirstLoadEnded] = useState(false);

  return (
    <Portal hostName={livePageHost(page.id)} style={StyleSheet.absoluteFill}>
      <WebView<object>
        ref={(webView) => view.bind(webView)}
        source={{ uri: start.page }}
        proxy={proxy ?? { id: page.hostId, port: 0 }}
        style={[styles.fill, { backgroundColor: firstLoadEnded ? palette.background : 'transparent' }]}
        pullToRefreshEnabled
        injectedJavaScript={SEND_TITLE}
        onMessage={({ nativeEvent }) => {
          const title = sentTitle(nativeEvent.data);
          if (title) view.set({ title });
        }}
        onNavigationStateChange={(navigation) => {
          if (navigation.title) view.set({ title: navigation.title });
          if (!navigating.current && !navigation.loading && navigation.url && navigation.url !== view.where().page) {
            view.set({ where: { page: navigation.url, scrollY: 0 } });
          }
        }}
        onLoadEnd={({ nativeEvent }: { nativeEvent: { url: string } }) => {
          setFirstLoadEnded(true);
          // Back where the page was, once, and only on that page: a link
          // followed since makes the old offset meaningless.
          if (scrolled.current) return;
          scrolled.current = true;
          if (nativeEvent.url !== start.page) return;
          say(`scrolling ${start.page} back to ${Math.round(start.scrollY)}`);
          view.scrollTo(start.scrollY);
        }}
        onScroll={({ nativeEvent }: { nativeEvent: { contentOffset: { y: number } } }) => {
          view.move({ ...view.where(), scrollY: nativeEvent.contentOffset.y });
          systemClock.cancel(settle.current);
          settle.current = systemClock.after(SCROLL_SETTLE_MS, () => view.set({}));
        }}
        onContentProcessDidTerminate={() => {
          navigating.current = false;
          view.stopped();
        }}
        onLoadProgress={({ nativeEvent }) => view.advanced(nativeEvent.progress)}
        onLoadStart={({ nativeEvent }) => {
          navigating.current = true;
          view.started(nativeEvent.url);
        }}
        onLoad={({ nativeEvent }) => {
          navigating.current = false;
          if (nativeEvent.url && nativeEvent.url !== view.where().page) view.set({ where: { page: nativeEvent.url, scrollY: 0 } });
          view.ended();
        }}
        onError={({ nativeEvent }) => {
          navigating.current = false;
          // WebKit reports the old document here. The top frame named its destination at load start.
          view.ended(nativeEvent.description);
          say(`could not load ${view.failure()?.url}: ${nativeEvent.description}`);
        }}
        onHttpError={({ nativeEvent }) => say(`${nativeEvent.url} answered ${nativeEvent.statusCode}`)}
        // The screen owns both the first-load error and the title of a failed link.
        renderError={() => <View />}
      />
    </Portal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

/**
 * Sends the page's own title to the app, at once and at each change of it.
 * WebKit gives the native title late or not at all on a page that loads
 * through the Host's proxy, and a page that changes its title later fires no
 * navigation event, so the page tells it (ADR 0068).
 */
const SEND_TITLE = `(function () {
  var last = null;
  function send() {
    var title = document.title || '';
    if (title === last) return;
    last = title;
    window.ReactNativeWebView.postMessage(JSON.stringify({ muxifyTitle: title }));
  }
  send();
  new MutationObserver(send).observe(document.head || document.documentElement, { subtree: true, childList: true, characterData: true });
})();
true;`;

/** The title in a message of SEND_TITLE, or null for any other message. */
export function sentTitle(data: string): string | null {
  try {
    const message: unknown = JSON.parse(data);
    if (typeof message !== 'object' || message === null || !('muxifyTitle' in message)) return null;
    return typeof message.muxifyTitle === 'string' ? message.muxifyTitle.trim() || null : null;
  } catch {
    return null;
  }
}
