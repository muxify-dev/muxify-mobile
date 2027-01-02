import './native-menus';

import { fireEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { TestInstance } from 'test-renderer';

import type { ChatListEvent, WireRow } from '@/chat/chat-list-contract';
import { deviceSettingsStore } from '@/settings/device-settings';
import type { Settings } from '@/settings/settings';
import { createHostConnections, type Dial, type HostConnections } from '@/ssh/host-connections';
import { parseEnvironment } from '@/topics/environment';
import { deviceHostStore } from '@/storage/device-store';
import { isLabelOnHost } from '@/domain/host-mark';
import { QUIET_MS } from '@/domain/viewport-probe';
import { placeOwner, type Host, type PlaceTab } from '@/storage/records';
import type { TmuxExecResult } from '@/tmux/transport';

import { fakeHostServer, snapshotPush } from './fake-host-server';

/*
 * The whole app, from its root layout down, in Jest: Expo Router's own
 * navigator over every route in src/app, with fakes only where the app meets
 * something outside it. Native views and modules render as named host
 * elements, the documents directory and the keychain are in memory, SSH is
 * `fakeSsh`, and each Connection's Host Server is a `fakeHostServer`. All
 * between — the stores, the Connections, the Listing feed, every screen and
 * provider — is the app's own code.
 *
 * Import this module before any app module: its `jest.mock` calls must come
 * first. One `mountApp` per test file, as module state (the stores, the
 * Connections, Home's cold start) lives as long as the file's modules.
 */

/**
 * The Chat List (ADR 0072) as native holds it: a host element `ChatList` with `rows`, the rows in their order with the
 * content of each, from all the batches it got. A batch carries the content only of a row that native does not have.
 */
function mockChatList(): unknown {
  const React = jest.requireActual<typeof import('react')>('react');
  return function ChatList(props: { batch: string; children?: React.ReactNode }) {
    const held = React.useRef(new Map<string, { rev: number }>()).current;
    let rows: object[] = [];
    if (props.batch !== '') {
      const batch = JSON.parse(props.batch) as { order: { key: string; rev: number }[]; rows: { key: string; rev: number }[] };
      for (const row of batch.rows) held.set(`${row.key}#${row.rev}`, row);
      rows = batch.order.map((stamp) => held.get(`${stamp.key}#${stamp.rev}`)!);
    }
    return React.createElement('ChatList', { ...props, rows }, props.children);
  };
}

/** SwiftUI modifiers as plain records, so a test reads `accessibilityLabel` from them. */
function mockModifiers(): object {
  const modifier = (name: string): unknown => new Proxy((value: unknown, ...rest: unknown[]) => ({ name, value, rest }), {
    get: (target, key) => (typeof key === 'string' && key !== 'prototype' ? modifier(key) : Reflect.get(target, key)),
  });
  return new Proxy({}, { get: (_, key) => (key === '__esModule' ? false : modifier(String(key))) });
}

jest.mock('expo', () => {
  // The app's own native modules (modules/*): calls do nothing, events never come.
  // The Tailscale node answers that it is off, as on a phone never signed in.
  // expo-observe has no integrations on, so expo-image reports no image.
  const fakes: Record<string, object> = {
    Tailnet: { status: async () => ({ state: 'Off', signedInBefore: false }) },
    ExpoObserve: { getIntegrations: () => ({}) },
  };
  const module = (name: string) => new Proxy(fakes[name] ?? {}, {
    get: (target, key) => (key in target ? Reflect.get(target, key)
      : key === 'then' ? undefined : key === 'addListener' ? () => ({ remove() {} }) : () => undefined),
  });
  return {
    ...jest.requireActual('expo'),
    requireOptionalNativeModule: module,
    requireNativeModule: module,
    requireNativeView: (moduleName: string, viewName?: string) => (moduleName === 'ChatList' ? mockChatList() : (require('./native-elements') as typeof import('./native-elements')).mockNativeElement(viewName ?? moduleName)),
  };
});
// The app's CSS is for the web build, and Jest would read it as JavaScript.
jest.mock('@/global.css', () => ({}));
jest.mock('@expo/ui/swift-ui', () => (require('./native-elements') as typeof import('./native-elements')).mockNativeElements({
  __esModule: false,
  useNativeState: (value: unknown) => (require('./native-elements') as typeof import('./native-elements')).useMockNativeState(value),
}));
jest.mock('@expo/ui/swift-ui/modifiers', () => mockModifiers());
jest.mock('@expo/ui/community/masked-view', () => (require('./native-elements') as typeof import('./native-elements')).mockNativeElements());
jest.mock('react-native-webview', () => (require('./native-elements') as typeof import('./native-elements')).mockNativeElements());
jest.mock('expo-libghostty', () => (require('./native-elements') as typeof import('./native-elements')).mockNativeElements());
jest.mock('expo-symbols', () => (require('./native-elements') as typeof import('./native-elements')).mockNativeElements());
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
jest.mock('@osuki-dev/react-native-ssh', () => ({
  connect: () => Promise.reject(new Error('The harness dials through fakeSsh, not the SSH library.')),
}));

/** The documents directory, in memory: the Hosts records and the settings. */
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const pathOf = (parts: unknown[]) => parts.map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = pathOf(parts); }
    get exists() { return files.has(this.uri); }
    get name() { return this.uri.split('/').pop() ?? ''; }
    create() { files.set(this.uri, ''); }
    writeSync(contents: string) { files.set(this.uri, contents); }
    async text() { return files.get(this.uri) ?? ''; }
    textSync() { return files.get(this.uri) ?? ''; }
    delete() { files.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = pathOf(parts); }
    get exists() { return true; }
    create() {}
    list() { return []; }
  }
  return { File, Directory, Paths: { document: 'documents', cache: 'cache' } };
});
jest.mock('expo-secure-store', () => {
  const items = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: async (key: string) => items.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { items.set(key, value); },
    deleteItemAsync: async (key: string) => { items.delete(key); },
  };
});
/** The Log stays real; only its files are in memory. */
jest.mock('@/diagnostics/device-archive', () => {
  const files = new Map<string, string>();
  const { createLogArchive } = jest.requireActual('@/diagnostics/archive');
  return {
    deviceArchive: (launch: unknown) => createLogArchive({
      names: () => [...files.keys()],
      read: (name: string) => files.get(name) ?? '',
      write: (name: string, text: string) => files.set(name, text),
      append: (name: string, text: string) => files.set(name, (files.get(name) ?? '') + text),
      remove: (name: string) => files.delete(name),
    }, launch),
  };
});
/** The app's Connections, real, on the harness's SSH and Host Server. */
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => {
    if (!mockConnections) throw new Error('mountApp makes the Connections: call it before the app reaches a Host.');
    return mockConnections;
  },
}));
let mockConnections: HostConnections | null = null;

/**
 * SSH as the Connections see it. Each `exec` is kept in `commands` and
 * answered by `exec`, which a test sets; the Host Server answers through
 * `fakeHostServer`, so a Host with a live one sends no tmux command at all.
 * There is no Control Connection yet, so the Terminal Screen cannot attach.
 */
function fakeSsh() {
  const commands: string[] = [];
  const ssh = {
    commands,
    /** The Hosts dialed, in order. */
    dialed: [] as Host[],
    /** The Hosts whose Connection was closed, in order. */
    disconnected: [] as Host[],
    /** The display names of Hosts that cannot be reached: a dial to one times out, as a Host that is off does. */
    down: new Set<string>(),
    exec: (_command: string): TmuxExecResult => ({ stdout: '', stderr: '', exitCode: 0 }),
    dial: (async (host) => {
      ssh.dialed.push(host);
      if (ssh.down.has(host.displayName)) throw Object.assign(new Error('Timed out'), { code: 'TIMEOUT' });
      return {
        transport: {
          exec: async (command) => {
            commands.push(command);
            return ssh.exec(command);
          },
          openTerminal: () => Promise.reject(new Error('not in this test')),
          openControl: () => Promise.reject(new Error('The harness has no Control Connection.')),
        },
        // Its presence starts the Host Server; `startServer` answers in its place, by the Host it names.
        openServerChannel: Object.assign(() => Promise.reject(new Error('The harness Host Server needs no channel.')), { host }),
        fingerprint: 'SHA256:harness',
        verdict: { kind: 'known' },
        isConnected: () => true,
        disconnect: async () => { ssh.disconnected.push(host); },
      };
    }) as Dial,
  };
  return ssh;
}

/** A Host on the phone, as Home lists it. */
export interface HostSeed {
  displayName: string;
  address?: string;
  /** Turned off in Settings before the app starts. */
  disabled?: true;
}

export interface MountOptions {
  /** The route the app opens at, or the route made from the saved Hosts, as a link names a Host by its id. Home by default. */
  at?: string | ((hosts: Host[]) => string);
  /** The Hosts saved on the phone before the app starts. */
  hosts?: HostSeed[];
  /** The settings saved before the app starts; the rest are the defaults. */
  settings?: Partial<Settings> | ((hosts: Host[]) => Partial<Settings>);
  /** The Last Place saved before the app starts: a Session of the Host with the display name. */
  lastPlace?: { host: string; session: string; topicId?: string; tab?: PlaceTab };
  /** The display names of Hosts that cannot be reached from the start: `app.ssh.down` changes it later. */
  unreachable?: string[];
  /**
   * The display names of Hosts that have a Host Server of their own, `app.hostServers[name]`; every other Host
   * is served by `app.hostServer`. A test that shows two Hosts with different Boards names both.
   */
  servers?: string[];
  /** The Host Server pushes nothing until the test does: a Host that has not answered yet. */
  silent?: boolean;
  /** The Listings saved before the app starts: what the Host with the display name pushed last run, as its JSON. */
  listings?: { host: string; snapshot: object; at?: number }[];
}

/** The labels of a node: its words, its title, its accessibility label, or the one in its SwiftUI modifiers. */
function labelsOf(props: Record<string, unknown>): string[] {
  const labels: string[] = [];
  // VoiceOver skips a node that is hidden from it, so it has no label to find.
  if (Array.isArray(props.modifiers) && (props.modifiers as ({ name?: string; value?: unknown } | null)[]).some((each) => each?.name === 'accessibilityHidden' && each.value === true)) return labels;
  for (const key of ['accessibilityLabel', 'label', 'title', 'children']) {
    if (typeof props[key] === 'string') labels.push(props[key]);
  }
  if (Array.isArray(props.modifiers)) {
    for (const each of props.modifiers as ({ name?: string; value?: unknown } | null)[]) {
      if (each?.name === 'accessibilityLabel' && typeof each.value === 'string') labels.push(each.value);
    }
  }
  return labels;
}

/** A bar button item of a native header, as react-native-screens hands it to iOS. */
interface HeaderItem {
  type?: string;
  buttonId?: string;
  menuId?: string;
  hidden?: boolean;
  accessibilityLabel?: string;
  title?: string;
  label?: string;
  menu?: { items?: HeaderItem[] };
  items?: HeaderItem[];
}

/** One thing a tap can reach: a node of the screen, or an item of its header bar. */
type Target =
  | { kind: 'node'; node: TestInstance }
  | { kind: 'header'; config: TestInstance; item: HeaderItem };

/** The node and everything under it that `matches`. */
const nodesIn = (node: TestInstance, matches: (each: TestInstance) => boolean) => node.queryAll(matches, { includeSelf: true });

/**
 * The screen on top of the stack: the last one that iOS does not hide. A
 * sheet is on top of the screen it covers; the screens under a push are
 * hidden.
 */
function topScreen(): TestInstance {
  const shown = nodesIn(screen.container, (node) => String(node.type) === 'RNSScreen' && node.props['aria-hidden'] !== true);
  const top = shown[shown.length - 1];
  if (!top) throw new Error('No screen is on show.');
  return top;
}

/** Whether the node is in a sheet that is not up: the harness renders a BottomSheet's content always, iOS only while it is presented. */
function inClosedSheet(node: TestInstance): boolean {
  for (let at: TestInstance | null = node; at; at = at.parent) {
    if (String(at.type) === 'BottomSheet' && at.props.isPresented !== true) return true;
  }
  return false;
}

/** Whether a node's label is `label`, or `label` followed by ", on {Host}", which a card's label ends with while more than one Host is on. */
function namesLabel(has: string, label: string): boolean {
  return /^(Topic|Session) /.test(label) ? isLabelOnHost(has, label) : has === label;
}

/** What has the label on the top screen: its nodes, then the items of its header bar and their menus. */
function targets(label: string): Target[] {
  const top = topScreen();
  const found: Target[] = nodesIn(top, (node) => typeof node.type === 'string' && String(node.type) !== 'Section' && node.props.hidden !== true && labelsOf(node.props).some((each) => namesLabel(each, label)) && !inClosedSheet(node))
    .map((node) => ({ kind: 'node', node }));
  for (const config of nodesIn(top, (node) => String(node.type) === 'RNSScreenStackHeaderConfig')) {
    const visit = (items: HeaderItem[] | undefined) => {
      for (const item of items ?? []) {
        if (item.hidden) continue;
        if (labelsOf(item as Record<string, unknown>).some((each) => namesLabel(each, label))) found.push({ kind: 'header', config, item });
        visit(item.menu?.items);
      }
    };
    visit(config.props.headerLeftBarButtonItems);
    visit(config.props.headerRightBarButtonItems);
  }
  return found;
}

/**
 * Runs what iOS runs when a drag drops the row with the label on the row with
 * `onto`: the `onMove` of their list, with SwiftUI's offsets.
 */
function drop(label: string, onto: string): void {
  const [from] = targets(label);
  if (from?.kind !== 'node') throw new Error(`No row with the label "${label}".`);
  let list: TestInstance | null = from.node;
  while (list && typeof list.props.onMove !== 'function') list = list.parent;
  if (!list) throw new Error(`"${label}" is in no list that takes a drag.`);
  const rows = list.children.filter((child): child is TestInstance => typeof child !== 'string');
  const index = (each: string) => rows.findIndex((row) => nodesIn(row, (node) => labelsOf(node.props).includes(each)).length > 0);
  const [source, target] = [index(label), index(onto)];
  if (target < 0) throw new Error(`No row with the label "${onto}" in the list of "${label}".`);
  list.props.onMove([source], target > source ? target + 1 : target);
}

/**
 * Runs what iOS runs for a swipe on the row with the label and a tap on its
 * Delete: the `onDelete` of its list. A row with `deleteDisabled` has no
 * Delete, so the swipe fails.
 */
function swipeDelete(label: string): void {
  const [from] = targets(label);
  if (from?.kind !== 'node') throw new Error(`No row with the label "${label}".`);
  let list: TestInstance | null = from.node;
  while (list && typeof list.props.onDelete !== 'function') list = list.parent;
  if (!list) throw new Error(`"${label}" is in no list that deletes a row.`);
  const rows = list.children.filter((child): child is TestInstance => typeof child !== 'string');
  const index = rows.findIndex((row) => nodesIn(row, (node) => labelsOf(node.props).includes(label)).length > 0);
  const modifiers = (rows[index]?.props.modifiers as { name: string; value: unknown }[] | undefined) ?? [];
  if (modifiers.some((each) => each.name === 'deleteDisabled' && each.value !== false)) {
    throw new Error(`"${label}" has no Delete: its row is deleteDisabled.`);
  }
  list.props.onDelete([index]);
}

/** Runs what a tap on the target runs. A menu's button only opens the menu, which the harness shows always. */
async function tap(target: Target): Promise<void> {
  if (target.kind === 'header') {
    const { config, item } = target;
    if (item.menuId !== undefined) config.props.onPressHeaderBarButtonMenuItem({ nativeEvent: { menuId: item.menuId } });
    else if (item.type === 'button') config.props.onPressHeaderBarButtonItem({ nativeEvent: { buttonId: item.buttonId } });
    return;
  }
  const { props } = target.node;
  if (typeof props.onPress === 'function') props.onPress();
  else if (typeof props.onSelected === 'function') props.onSelected();
  else if (props.accessibilityRole === 'button') await fireEvent.press(target.node);
  else throw new Error(`${String(target.node.type)} "${labelsOf(props)[0]}" takes no tap.`);
}

/**
 * Mounts the whole app at a route, on a fresh `fakeSsh` and `fakeHostServer`.
 * The Host Server's `snapshot` subscription stays open, so a test pushes the
 * Host's next state with `pushSnapshot`; its first snapshot holds nothing
 * unless the test sets `hostServer.streams.snapshot` before the app reaches
 * the Host.
 *
 * Every helper looks at the screen on top of the stack only, as a user does.
 */
export async function mountApp(options: MountOptions = {}) {
  if (mockConnections) throw new Error('One mountApp per test file: the app\'s module state lives as long as the file\'s modules.');
  const ssh = fakeSsh();
  for (const name of options.unreachable ?? []) ssh.down.add(name);
  const hostServer = fakeHostServer();
  hostServer.streams.snapshot = options.silent ? [] : [snapshotPush()];
  const hostServers: Record<string, ReturnType<typeof fakeHostServer>> = {};
  for (const name of options.servers ?? []) {
    hostServers[name] = fakeHostServer();
    hostServers[name].streams.snapshot = options.silent ? [] : [snapshotPush()];
  }
  mockConnections = createHostConnections({
    dial: ssh.dial,
    store: deviceHostStore(),
    startServer: (server) => {
      const host = (server.open as { host?: Host }).host;
      return (host && hostServers[host.displayName] ? hostServers[host.displayName]! : hostServer).server;
    },
    connectionId: () => 'test',
  });
  const hosts: Host[] = [];
  for (const seed of options.hosts ?? []) {
    hosts.push(await deviceHostStore().saveHost({
      host: { displayName: seed.displayName, address: seed.address ?? `${seed.displayName.toLowerCase().replace(/\W+/g, '-')}.local`, port: 22 },
      identity: { username: 'me', kind: 'password' },
      credential: 'secret',
    }));
    if (seed.disabled) {
      await deviceHostStore().setHostDisabled(hosts.at(-1)!.id, true);
    }
  }

  if (options.settings) {
    const settings = typeof options.settings === 'function' ? options.settings(hosts) : options.settings;
    await deviceSettingsStore().save({ ...(await deviceSettingsStore().load()), ...settings });
  }
  if (options.lastPlace) {
    const { host: name, session, topicId } = options.lastPlace;
    const host = hosts.find((each) => each.displayName === name);
    if (!host) throw new Error(`The Last Place names "${name}", which is no Host of mountApp's hosts.`);
    const { tab } = options.lastPlace;
    if (tab) await deviceHostStore().rememberPlace({
      hostId: host.id, session, owner: placeOwner(topicId ?? null, session), tab,
      window: { id: tab.window, index: 0, name: 'shell' }, pane: '%1', at: new Date().toISOString(),
    });
    await deviceHostStore().rememberLastPlace({ hostId: host.id, session, topicId: topicId ?? null });
  }

  for (const { host: name, snapshot, at: received } of options.listings ?? []) {
    const host = hosts.find((each) => each.displayName === name);
    if (!host) throw new Error(`The saved Listing names "${name}", which is no Host of mountApp's hosts.`);
    await deviceHostStore().saveListing({ hostId: host.id, snapshot: parseEnvironment(snapshot), at: received ?? Date.now() });
  }

  const at = typeof options.at === 'function' ? options.at(hosts) : options.at;
  const rendered = await renderRouter('src/app', { initialUrl: at ?? '/' });

  /** Runs the timers and promises that are due, as the app idles between taps. */
  const settle = () => act(async () => { await jest.runOnlyPendingTimersAsync(); });
  /** Waits, on the test's timers, until the top screen has something with the label. */
  const waitForLabel = (label: string) => waitFor(() => {
    if (targets(label).length === 0) throw new Error(`Nothing with the label "${label}" on ${rendered.getPathname()}.`);
  });
  const chatList = () => {
    const [list] = nodesIn(topScreen(), (node) => String(node.type) === 'ChatList');
    if (!list) throw new Error(`No Chat List on ${rendered.getPathname()}.`);
    return list;
  };
  /** The one thing with the label on the top screen, once it is there. */
  const only = async (label: string) => {
    await waitForLabel(label);
    // A Button and the Text of its own label are one thing: the Button.
    const matched = targets(label);
    const labelOfButton = (target: (typeof matched)[number]) => target.kind === 'node' && String(target.node.type) === 'Text' && matched.some((other) => other.kind === 'node' && other.node !== target.node && (String(other.node.type) === 'Button' || other.node.props.accessibilityRole === 'button') && nodesIn(other.node, (node) => node === target.node).length > 0);
    const found = matched.filter((target) => !labelOfButton(target));
    if (found.length > 1) throw new Error(`${found.length} things with the label "${label}" on ${rendered.getPathname()}.`);
    return found[0]!;
  };

  const searchBarAct = async (send: (bar: TestInstance) => void) => {
    const [bar] = nodesIn(topScreen(), (node) => String(node.type) === 'RNSSearchBar');
    if (!bar) throw new Error(`No Go to field in the bar of ${rendered.getPathname()}.`);
    await act(async () => send(bar));
    await settle();
  };

  // The list runs under the bar (ADR 0092): its scroll view starts at the top of the screen, and Home leaves out
  // the part under the bar. A row on screen is well below any bar.
  const LIST_FRAME = { x: 0, y: 0, width: 300, height: 800 };
  const ROW_ON_SCREEN_Y = 400;

  /**
   * Answers the Touch hold's question of the rows on screen (ADR 0083): each row whose id matches `onScreen` says it
   * is in the middle of the list's window, below the bar, the others say they are far below it. A row asks only while
   * the hold probes.
   */
  const modifiersOf = (node: TestInstance) => (node.props.modifiers as { name: string; value?: unknown }[] | undefined) ?? [];
  const frameOf = (node: TestInstance) => modifiersOf(node).find((modifier) => modifier.name === 'onGeometryChange');
  const answerRows = async (onScreen: RegExp) => {
    await act(async () => {
      for (const node of nodesIn(topScreen(), (each) => typeof each.type === 'string' && frameOf(each) !== undefined)) {
        const id = modifiersOf(node).find((modifier) => modifier.name === 'id')?.value as string | undefined;
        const frame = id === undefined ? LIST_FRAME : { x: 0, y: onScreen.test(id) ? ROW_ON_SCREEN_Y : 5000, width: 300, height: 20 };
        (frameOf(node)!.value as (frame: unknown) => void)(frame);
      }
      await jest.advanceTimersByTimeAsync(QUIET_MS);
    });
  };

  const app = {
    ssh,
    /** The top screen's scroll view tells its frame, from the top of the screen, as it does when its list appears: the hold's probe needs it. */
    listAppears: async () => {
      await act(async () => {
        for (const node of nodesIn(topScreen(), (each) => typeof each.type === 'string' && frameOf(each) !== undefined && !modifiersOf(each).some((modifier) => modifier.name === 'id'))) {
          (frameOf(node)!.value as (frame: unknown) => void)(LIST_FRAME);
        }
      });
    },
    hostServer,
    /** The Host Servers of the Hosts named in `servers`, by display name. */
    hostServers,
    /** The Hosts saved before the start, with their ids. */
    hosts,
    /** The route on show, as `/terminal`. */
    pathname: () => rendered.getPathname(),
    searchParams: () => rendered.getSearchParams(),
    waitFor: waitForLabel,
    /** Whether the top screen has something with the label now, with no wait: for what must stay away. */
    shows: (label: string) => targets(label).length > 0,
    /** Lets the time pass while the app idles, with its timers: for what must not happen in that time. */
    idle: async (ms: number) => {
      await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
      await settle();
    },
    /** Taps the one thing with the label: a row, a button, a menu item, a header button. */
    press: async (label: string) => {
      const target = await only(label);
      await act(async () => tap(target));
      await settle();
    },
    /** Taps the one thing with the label inside the one menu or view with the label `within`: an item of ＋ that a Host's ⋯ also has, or of a Host's submenu in the bar. */
    pressIn: async (within: string, label: string) => {
      const outer = await only(within);
      if (outer.kind === 'header') {
        const items: HeaderItem[] = [];
        const visit = (list: HeaderItem[] | undefined) => {
          for (const item of list ?? []) {
            if (item.hidden) continue;
            if (labelsOf(item as Record<string, unknown>).includes(label)) items.push(item);
            visit(item.items ?? item.menu?.items);
          }
        };
        visit(outer.item.items ?? outer.item.menu?.items);
        if (items.length !== 1) throw new Error(`${items.length} things with the label "${label}" in the menu "${within}" on ${rendered.getPathname()}.`);
        await act(async () => tap({ kind: 'header', config: outer.config, item: items[0]! }));
        await settle();
        return;
      }
      const found = nodesIn(outer.node, (node) => typeof node.type === 'string' && String(node.type) !== 'Section' && node.props.hidden !== true && labelsOf(node.props).includes(label));
      if (found.length !== 1) throw new Error(`${found.length} things with the label "${label}" in "${within}" on ${rendered.getPathname()}.`);
      await act(async () => tap({ kind: 'node', node: found[0]! }));
      await settle();
    },
    /** Taps the item with the label in the context menu of the one row with the label `row`: the nearest menu that holds the item. */
    pressInRowMenu: async (row: string, label: string) => {
      const target = await only(row);
      if (target.kind !== 'node') throw new Error(`"${row}" is a header item, which has no context menu.`);
      let menu: TestInstance | null = target.node.parent;
      const itemsOf = (node: TestInstance) => nodesIn(node, (each) => typeof each.type === 'string' && each.props.hidden !== true && labelsOf(each.props).includes(label));
      while (menu && itemsOf(menu).length === 0) menu = menu.parent;
      const found = menu ? itemsOf(menu) : [];
      if (found.length !== 1) throw new Error(`${found.length} things with the label "${label}" in the menu of "${row}" on ${rendered.getPathname()}.`);
      await act(async () => tap({ kind: 'node', node: found[0]! }));
      await settle();
    },
    /** Sets the switch with the label, as a tap on it does. */
    toggle: async (label: string, on: boolean) => {
      const target = await only(label);
      if (target.kind !== 'node' || typeof target.node.props.onIsOnChange !== 'function') throw new Error(`"${label}" is no switch.`);
      await act(async () => target.node.props.onIsOnChange(on));
      await settle();
    },
    /** Picks a value of the segmented control with the label, as a tap on its segment does. */
    select: async (label: string, value: string) => {
      const target = await only(label);
      if (target.kind !== 'node' || typeof target.node.props.onSelectionChange !== 'function') throw new Error(`"${label}" is no picker.`);
      await act(async () => target.node.props.onSelectionChange(value));
      await settle();
    },
    /** The SF Symbols drawn in the one thing with the label on the top screen, as a card's mark. */
    symbolsIn: async (label: string) => {
      const target = await only(label);
      if (target.kind !== 'node') throw new Error(`"${label}" is a header item, which draws no symbols here.`);
      return nodesIn(target.node, (node) => typeof node.props.systemName === 'string' && typeof node.type === 'string')
        .map((node) => node.props.systemName as string);
    },
    /** What VoiceOver reads after the label of the one thing with the label on the top screen, or null. */
    spokenValueOf: async (label: string) => {
      const target = await only(label);
      if (target.kind !== 'node') throw new Error(`"${label}" is a header item, which has no accessibility value here.`);
      const modifier = (target.node.props.modifiers as { name: string; value?: string }[] | undefined)?.find((each) => each.name === 'accessibilityValue');
      return modifier?.value ?? null;
    },
    /** The text of every Text drawn in the one row with the label, in order: what the row shows. */
    textsIn: async (row: string) => {
      const target = await only(row);
      if (target.kind !== 'node') throw new Error(`"${row}" is a header item, which has no text.`);
      return nodesIn(target.node, (node) => String(node.type) === 'Text' && typeof node.props.children === 'string').map((node) => node.props.children as string);
    },
    /** The titles of the sections of the context menu of the one row with the label, in order: a section with no title is left out. */
    menuTitles: async (row: string) => {
      const target = await only(row);
      if (target.kind !== 'node') throw new Error(`"${row}" is a header item, which has no context menu.`);
      let menu: TestInstance | null = target.node.parent;
      while (menu && String(menu.type) !== 'ContextMenu') menu = menu.parent;
      if (!menu) throw new Error(`"${row}" has no context menu on ${rendered.getPathname()}.`);
      return nodesIn(menu, (node) => String(node.type) === 'Section' && typeof node.props.title === 'string').map((node) => node.props.title as string);
    },
    /** The labels, in the order the top screen shows them, top to bottom; a label it does not show is left out. */
    order: (labels: string[]) => {
      const nodes = nodesIn(topScreen(), (node) => typeof node.type === 'string');
      const at = (label: string) => nodes.findIndex((node) => labelsOf(node.props).some((each) => namesLabel(each, label)));
      return labels.filter((label) => at(label) >= 0).sort((a, b) => at(a) - at(b));
    },
    /** Drags the row with the label onto the row with `onto`, in a list that takes a drag. */
    drag: async (label: string, onto: string) => {
      await waitForLabel(label);
      await act(async () => drop(label, onto));
      await settle();
    },
    /** A swipe on the row with the label and a tap on its Delete, in a list that deletes rows. */
    swipeDelete: async (label: string) => {
      await waitForLabel(label);
      await act(async () => swipeDelete(label));
      await settle();
    },
    /** Whether the Form of the top screen is in edit mode, so its lists show their drag handles. */
    editing: () =>
      nodesIn(topScreen(), (node) => String(node.type) === 'Form')
        .some((form) => ((form.props.modifiers as { name: string; value: unknown; rest: unknown[] }[] | undefined) ?? [])
          .some((each) => each.name === 'environment' && each.value === 'editMode' && each.rest[0] === 'active')),
    /** The rows that the Chat List on the top screen draws, in their order, with what each draws. */
    chatRows: () => chatList().props.rows as WireRow[],
    /** Sends what the Chat List on the top screen sends when the user acts on a row, as a tap on a thread row. */
    chatEvent: async (event: ChatListEvent) => {
      const list = chatList();
      await act(async () => list.props.onChatListEvent({ nativeEvent: event }));
      await settle();
    },
    /** The id that the top screen's list was last told to scroll to, as its `scrollPosition` holds it, or null for none. */
    scrolledTo: (): string | null => {
      const lists = nodesIn(topScreen(), (node) => String(node.type) === 'ScrollView');
      const position = lists.flatMap((node) => (node.props.modifiers as { name: string; value: { value: string | null } }[] | undefined) ?? [])
        .find((modifier) => modifier.name === 'scrollPosition');
      return position?.value.value ?? null;
    },
    /** A pull to refresh on the top screen's list, as the user's pull runs the scroll view's `refreshable` handler. */
    pull: async () => {
      const handlers = nodesIn(topScreen(), (node) => String(node.type) === 'ScrollView')
        .flatMap((node) => (node.props.modifiers as { name: string; value: () => Promise<void> }[] | undefined) ?? [])
        .filter((modifier) => modifier.name === 'refreshable');
      if (handlers.length !== 1) throw new Error(`${handlers.length} pull to refresh handlers on ${rendered.getPathname()}.`);
      await act(async () => { await handlers[0]!.value(); });
      await settle();
    },
    /** The Go to field in the bar of the top screen: a tap on it, its text, its Return and its Cancel, as iOS sends them. */
    searchBar: {
      focus: () => searchBarAct((bar) => bar.props.onSearchFocus?.({ nativeEvent: {} })),
      type: (text: string) => searchBarAct((bar) => bar.props.onChangeText?.({ nativeEvent: { text } })),
      submit: () => searchBarAct((bar) => bar.props.onSearchButtonPress?.({ nativeEvent: {} })),
      cancel: () => searchBarAct((bar) => bar.props.onCancelButtonPress?.({ nativeEvent: {} })),
      /** The words in the field while it is empty, or null when the top screen has no Go to field. */
      placeholder: () => (nodesIn(topScreen(), (node) => String(node.type) === 'RNSSearchBar')[0]?.props.placeholder as string | undefined) ?? null,
    },
    /** The words beside the chevron of the top screen's bar, or null when the chevron stands alone. */
    backTitle: (): string | null => {
      const bar = nodesIn(topScreen(), (node) => String(node.type) === 'RNSScreenStackHeaderConfig')[0];
      return !bar || bar.props.backTitleVisible === false ? null : bar.props.backTitle as string;
    },
    /** Goes back one screen, as the header's back button or the edge swipe does. */
    back: async () => {
      await act(async () => router.back());
      await settle();
    },
    /** Types into the text field with the label, replacing what it held, as SwiftUI does. */
    fill: async (label: string, text: string) => {
      const target = await only(label);
      if (target.kind !== 'node' || typeof target.node.props.text !== 'object') throw new Error(`"${label}" is no text field.`);
      const { props } = target.node;
      await act(async () => {
        props.text.value = text;
        props.onTextChange?.(text);
      });
      await settle();
    },
    /**
     * The Host's state changes: the Host Server pushes the whole of it to each
     * open `snapshot` subscription, and a later one starts from it. With `onScreen`, the rows whose id matches
     * answer the Touch hold's probe of the rows on screen before the app idles, as rows in view do.
     */
    pushSnapshot: async (snapshot: object, host?: string, onScreen?: RegExp) => {
      const server = host === undefined ? hostServer : hostServers[host];
      if (!server) throw new Error(`"${host}" has no Host Server of its own: name it in mountApp's \`servers\`.`);
      server.streams.snapshot = [snapshot];
      const open = server.subscriptions.filter((each) => !each.cancelled && each.kind === 'snapshot');
      await act(async () => { for (const each of open) each.push(snapshot); });
      if (onScreen !== undefined) await answerRows(onScreen);
      await settle();
    },
  };
  // The app has started its own timers by now, such as the time that a launch gives the Host. `settle` would run them out.
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  return app;
}
