import { channelEnded, HostServerError } from '@/ssh/host-server-channel';
import type { HostServer, HostServerState } from '@/ssh/host-server';
import type { SessionPathChoice } from '@/topics/session-paths';

/** One `environment` request as the Host Server got it. */
export interface SentWrite {
  command: Record<string, unknown>;
  target?: unknown;
  request: string;
  version: number;
}

/** One subscription of the fake: what the test can do to it. */
export interface FakeSubscription {
  /** What it follows: `snapshot`, `topic`, … */
  kind: string;
  payload: object;
  /** Whether the client cancelled it. */
  cancelled: boolean;
  /** Pushes one more item, as the Host does when its state changes. */
  push(item: unknown): void;
  /** The Host ends it: with `ok`, or with the error it throws. */
  end(error?: HostServerError): void;
}

/**
 * A live Host Server for screen tests. Each request is kept and answered by
 * `answer`, which a test sets: what it returns is the `ok` of the `end`, and
 * what it throws ends the request with that error. A request whose case is in
 * `on` (`session_paths`, `visit_session_path`, `browser_tabs`, `upload`) is answered there instead, with
 * the case's own payload. A subscription's first item is what `pushes` holds
 * for its kind (`snapshot`, `topic`). A kind in `streams` instead pushes each
 * of its items, one by one, and the subscription stays open: `subscriptions`
 * holds each one, to push more or end. `become` changes `state()`.
 *
 * What a test does not set, it answers as a current `muxify server` does:
 * live on protocol 2 with Go to and the conversation, `{}` for `ping`, the
 * visits and `mark_read`, no Browser Tabs, an upload's path (`invalid` for a
 * name that is no file name), `environmentAnswer` for a Host Write, and
 * `unsupported` for a request it does not know.
 * `src/test-support/fake-host-server.test.ts` holds it to the contract of
 * `host-server-contract.ts`, which `e2e/host-server-contract.test.ts` runs on
 * a real server.
 *
 * `onServer` is the part of the Connections that the Host Writes use.
 * `cancelled` holds each request whose call was cancelled, in that order.
 */
export function fakeHostServer() {
  const requests: object[] = [];
  const cancelled: object[] = [];
  const pushes: Record<string, unknown> = {};
  const streams: Record<string, unknown[]> = {};
  const subscriptions: FakeSubscription[] = [];
  const listeners = new Set<(state: HostServerState) => void>();
  let state: HostServerState = { kind: 'live', build: 'muxify test', protocol: 2, goTo: true, conversation: true, topicWindows: true, sayRequest: true, editTabs: true, reopenTabs: true, placeAfter: true };
  const on: Record<string, (value: unknown) => unknown> = {
    ping: () => ({}),
    visit_session_path: () => ({}),
    visit_session: () => ({}),
    mark_read: () => ({}),
    browser_tabs: () => [],
    upload: (chunk) => {
      const { name } = chunk as { name: string };
      if (name === '' || name === '.' || name === '..' || name.includes('/')) {
        throw new HostServerError('invalid', `an upload's name must be one file name, not "${name}"`);
      }
      return { path: `/tmp/muxify-paste.fake/${name}` };
    },
  };
  const fake = {
    requests,
    cancelled,
    pushes,
    streams,
    subscriptions,
    become: (next: HostServerState) => {
      state = next;
      for (const listener of [...listeners]) listener(next);
    },
    on,
    answer: ((payload) => {
      if ('environment' in payload) return environmentAnswer(payload.environment as SentWrite);
      throw new HostServerError('unsupported', `this muxify does not know the request ${Object.keys(payload)[0]}`);
    }) as (payload: Record<string, unknown>) => unknown,
    server: null as unknown as HostServer,
    onServer: <T,>(_host: unknown, work: (server: HostServer) => Promise<T>) => work(fake.server),
    /** The `environment` requests, in the order they went out. */
    writes: (): SentWrite[] =>
      requests.flatMap((payload) => ('environment' in payload ? [(payload as { environment: SentWrite }).environment] : [])),
  };
  fake.server = {
    state: () => state,
    onState: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: (payload) => {
      requests.push(payload);
      const [kind] = Object.keys(payload);
      const each = kind === undefined ? undefined : on[kind];
      const promise = Promise.resolve().then(() =>
        each ? each((payload as Record<string, unknown>)[kind!]) : fake.answer(payload as Record<string, unknown>));
      return Object.assign(promise, { cancel: () => { cancelled.push(payload); } });
    },
    subscribe: (payload, onItem) => {
      const [kind] = Object.keys(payload);
      let cancel = () => {};
      const promise = new Promise<unknown>((resolve, reject) => {
        const subscription: FakeSubscription = {
          kind: kind ?? '',
          payload: (payload as Record<string, object>)[kind!] ?? payload,
          cancelled: false,
          push: (item) => {
            if (!subscription.cancelled) onItem(item);
          },
          end: (error) => (error ? reject(error) : resolve({})),
        };
        cancel = () => {
          subscription.cancelled = true;
          reject(new HostServerError('cancelled', 'cancelled'));
        };
        void Promise.resolve().then(() => {
          if (subscription.cancelled) return;
          if (kind !== undefined && kind in streams) {
            subscriptions.push(subscription);
            for (const item of streams[kind]!) subscription.push(item);
          } else if (kind !== undefined && kind in pushes) onItem(pushes[kind]);
          else reject(new HostServerError('unsupported', `no push of ${kind} in this test`));
        });
      });
      return Object.assign(promise, { cancel: () => cancel() });
    },
    installAnswered: () => {},
    tryAgain: () => {},
    close: () => {},
  };
  return fake;
}

/** A Host Server from before Go to and the conversation: the phone records each folder visit on it. */
export const OLDER_HOST: HostServerState = { kind: 'live', build: 'muxify 1', protocol: 1 };

/** What a Host Server that stops before it answers ends a request with. */
export const lost = () => channelEnded();

/**
 * The `ok` of a Host Write as the Host gives it when the write succeeds: a
 * `create` makes the Topic with the Request's id, `add_session`,
 * `new_session`, `reopen` and `start_fresh` make a Session with one Window and one Pane, `mark_read`
 * says what it marked, and any other write names the Topic it acted on.
 */
export function environmentAnswer(write: SentWrite): object {
  const [command] = Object.keys(write.command);
  const args = (write.command[command!] ?? {}) as { chosen_name?: string; name?: string };
  const topic = (write.target as { topic?: { id?: string } } | undefined)?.topic?.id;
  const inTopic = topic === undefined ? {} : { topic_id: topic };
  switch (command) {
    case 'create':
      return { changed: { created: true, shown: { empty_topic: { id: write.request } }, topic_id: write.request } };
    case 'mark_read':
      return { read_changed: { pane_ids: [], topic_ids: [] } };
    case 'add_session':
    case 'new_session':
    case 'reopen':
    case 'start_fresh':
      return { changed: {
        created: false, pane: '%1', session: '$1', session_name: args.chosen_name ?? args.name ?? 'shell',
        shown: { window: { id: '@1' } }, ...inTopic, window: '@1',
      } };
    default:
      return { changed: { created: false, ...inTopic } };
  }
}

/** The `failed` end of a request that the Host could not do, with no `topic_failure`: a Window or a folder that is gone. */
export function hostFailure(message: string): HostServerError {
  return new HostServerError('failed', message);
}

/** The `failed` end of a refusal, with its `topic_failure`. */
export function refused(message: string, kind = 'tag_undefined'): HostServerError {
  return new HostServerError('failed', message, { kind, message, phase: 'nothing_changed' });
}

/** The `failed` end of a Request that the Host has in doubt. */
export function inDoubt(message: string): HostServerError {
  return new HostServerError('failed', message, { kind: 'request_in_doubt', message, phase: 'record_saved' });
}

/**
 * A `snapshot` push, as the Host Server sends it: these Topics, on the Bench
 * unless `benched` is false, with the card's `mark` (none by default), and
 * these Sessions, each in the Topic it names. A Topic with a `sortKey` sends it
 * as `sort_key`, and `lineKey` is the Bench line's own key (ADR 0082).
 */
export function snapshotPush(options: {
  topics?: { id: string; label: string; state?: string; benched?: boolean; pinned?: boolean; mark?: string; sortKey?: string }[];
  sessions?: { id: string; name: string; topic?: string; activity?: number }[];
  lineKey?: string;
} = {}): object {
  const sessions = options.sessions ?? [];
  const card = (topic: { id: string; label: string; state?: string; mark?: string; sortKey?: string }) => ({
    kind: 'topic', mark: topic.mark ?? null,
    ...(topic.sortKey === undefined ? {} : { sort_key: topic.sortKey }),
    sessions: sessions.filter((session) => session.topic === topic.id).map((session) => session.id),
    topic: { id: topic.id, label: topic.label, note: null, state: topic.state ?? 'empty', tags: [] },
  });
  return {
    no_topic: sessions.filter((session) => !session.topic).map((session) => session.id),
    pinned: (options.topics ?? []).filter((topic) => topic.pinned).map(card),
    sessions: sessions.map((session) => ({
      activity: session.activity ?? 1763100000, id: session.id, mark: null, name: session.name, topic: session.topic ?? null,
      windows: [{ active: true, browser_tabs: [], id: '@1', index: 0, mark: null, name: 'shell' }],
    })),
    sidebar: { sessions: true, topics: true },
    tags: [],
    unpinned: {
      kind: 'bench_line',
      above: (options.topics ?? []).filter((topic) => topic.benched === false && !topic.pinned).map(card),
      below: (options.topics ?? []).filter((topic) => topic.benched !== false).map(card),
      ...(options.lineKey === undefined ? {} : { sort_key: options.lineKey }),
    },
  };
}

/**
 * A `snapshot` push of the Board's `bw…` cards, with the Sessions that run: a
 * name that starts with `bwTop` is a Topic, a name with `~` after it is
 * Dormant, and any other name is a live Board Session. `running` names the
 * Sessions in no Topic that run, which a Benched Board Session is one of.
 */
export function boardPush(layout: { pinned: string; above: string; below: string; running?: string }): object {
  const names = (list: string) => list.split(' ').filter((name) => name !== '');
  const live = new Set<string>(names(layout.running ?? ''));
  const card = (name: string) => {
    const dormant = name.endsWith('~');
    const bare = name.replace(/~$/, '');
    if (bare.startsWith('bwTop')) {
      return { kind: 'topic', mark: null, sessions: [], topic: { id: `topic-${bare}`, label: bare, note: null, state: dormant ? 'dormant' : 'empty', tags: [] } };
    }
    if (dormant) return { kind: 'dormant_session', id: `board-${bare}`, name: bare, sessions: [] };
    live.add(bare);
    return { kind: 'session', mark: null, sessions: [`$${bare}`] };
  };
  const board = { pinned: names(layout.pinned).map(card), above: names(layout.above).map(card), below: names(layout.below).map(card) };
  return {
    no_topic: [...live].map((name) => `$${name}`),
    pinned: board.pinned,
    sessions: [...live].map((name) => ({
      activity: 1763100000, id: `$${name}`, mark: null, name, topic: null,
      windows: [{ active: true, browser_tabs: [], id: '@1', index: 0, mark: null, name: 'shell' }],
    })),
    sidebar: { sessions: true, topics: true },
    tags: [],
    unpinned: { kind: 'bench_line', above: board.above, below: board.below },
  };
}

/** A `topic` push: the Topic with these Sessions, each with one Window. */
export function topicPush(id: string, label: string, sessions: { id: string; name: string }[] = []): object {
  return { topic: {
    created_at: null, id, label, note: null, slug: label.toLowerCase(), state: sessions.length > 0 ? 'live' : 'empty', tags: [], title: label,
    sessions: sessions.map((session) => ({
      base_name: session.name, directory: '/work', id: session.id, name: session.name, worktree: null,
      windows: [{ active: true, browser_tabs: [], id: '@1', index: 0, mark: null, name: 'shell', panes: [] }],
    })),
  } };
}

/** Browser Tabs as `browser_tabs` lists them, as desktop Muxify stored them: no title until the page had one. */
export function storedTabs(urls: string[], active: number): { active: boolean; id: string; title: string; url: string }[] {
  return urls.map((url, index) => ({
    active: index === active, id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`, title: '', url,
  }));
}

/** A Session that `topic_choices` offers to Settle or Forget, with the Panes the Host reviewed in its Windows. */
export function offeredSession(session: {
  id: string;
  name: string;
  disposition?: 'keep' | 'kill';
  worktree?: { repository_path: string; path: string; branch: string | null };
}): object {
  return {
    disposition: session.disposition ?? 'kill', id: session.id, name: session.name, remove_worktree: false,
    reviewed_windows: { '@1': ['%1'] }, ...(session.worktree === undefined ? {} : { worktree: session.worktree }),
  };
}

/** The `ok` of `session_paths { topic }`: the Topic's folder choices, and the Sessions in no Topic. */
export function sessionPathChoicesJson(
  topic: { id: string; label: string },
  rows: SessionPathChoice[],
  sessions: { id: string; name: string; directory: string }[] = [],
): object {
  return {
    rows: rows.map((row) => ({
      also_in: row.alsoIn, directory: row.directory, in_this_topic: row.inThisTopic, kind: row.kind,
      label: row.label, last_visit: null, name: row.name, worktree: row.worktree,
    })),
    sessions: sessions.map((session) => ({ ...session, topic: null })),
    topic,
  };
}
