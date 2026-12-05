import { channelEnded, HostServerError } from '@/ssh/host-server-channel';
import type { HostServer, HostServerState } from '@/ssh/host-server';

/** One `environment` request as the Host Server got it. */
export interface SentWrite {
  command: Record<string, unknown>;
  target?: unknown;
  request: string;
  version: number;
}

/** One subscription of the fake: what the test can do to it. */
export interface FakeSubscription {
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
 * live on protocol 2 with Go to and the conversation, `{}` for `ping` and the
 * visits, no Browser Tabs, an upload's path, `environmentAnswer` for a Host
 * Write, and `unsupported` for a request it does not know.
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
  let state: HostServerState = { kind: 'live', build: 'muxify test', protocol: 2, goTo: true, conversation: true };
  const on: Record<string, (value: unknown) => unknown> = {
    ping: () => ({}),
    visit_session_path: () => ({}),
    visit_session: () => ({}),
    mark_read: () => ({}),
    browser_tabs: () => [],
    upload: (chunk) => ({ path: `/tmp/muxify-paste.fake/${(chunk as { name: string }).name}` }),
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
 * `create` makes the Topic with the Request's id, `add_session` and
 * `new_session` make a Session with one Window and one Pane, `mark_read`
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
 * A `snapshot` push, as the Host Server sends it: these Topics on the Bench,
 * and these Sessions, each in the Topic it names.
 */
export function snapshotPush(options: {
  topics?: { id: string; label: string; state?: string }[];
  sessions?: { id: string; name: string; topic?: string }[];
} = {}): object {
  const sessions = options.sessions ?? [];
  return {
    no_topic: sessions.filter((session) => !session.topic).map((session) => session.id),
    pinned: [],
    sessions: sessions.map((session) => ({
      activity: 1763100000, id: session.id, mark: null, name: session.name, topic: session.topic ?? null,
      windows: [{ active: true, browser_tabs: [], id: '@1', index: 0, mark: null, name: 'shell' }],
    })),
    sidebar: { sessions: true, topics: true },
    tags: [],
    unpinned: {
      kind: 'bench_line',
      above: [],
      below: (options.topics ?? []).map((topic) => ({
        kind: 'topic', mark: null,
        sessions: sessions.filter((session) => session.topic === topic.id).map((session) => session.id),
        topic: { id: topic.id, label: topic.label, note: null, state: topic.state ?? 'empty', tags: [] },
      })),
    },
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
