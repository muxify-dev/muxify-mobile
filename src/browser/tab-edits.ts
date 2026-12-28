import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { applyTabEdit, tabId, type ClosedEntryId, type OpenedTab, type TabEdit, type TabId } from '@/domain/window-tabs';
import { systemClock, type Clock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { outboxOf } from '@/outbox/outbox';
import { hostDoor } from '@/ssh/host-call';
import { deviceHostStore } from '@/storage/device-store';
import { findEnabledHost } from '@/storage/records';
import { appConnections } from '@/tmux/ssh-connection';
import { environmentRequest } from '@/topics/host-write-request';
import { array, number, object, string } from '@/topics/json-shape';
import { newRequestId, type RequestId } from '@/topics/request';

import type { BrowserTab, BrowserTabs } from './tabs';

const say = speakingAs(deviceLog(), 'browser');

/** A Window's Tabs in the Host's answer to an edit. */
interface AnsweredTabs {
  readonly revision: number;
  readonly tabs: readonly Omit<BrowserTab, 'active'>[];
}

/** What the phone knows of a Host's Tabs before the Host's push says it. */
export interface TabEditsState {
  /** The edits that the Host has not answered, in the order the user made them. */
  readonly pending: readonly { readonly request: RequestId; readonly window: string; readonly edit: TabEdit }[];
  /** By Window id. */
  readonly answered: ReadonlyMap<string, AnsweredTabs>;
  /** How many of the pending edits have had no answer for a second. */
  readonly waiting: number;
}

/**
 * The phone's edits of one Host's Browser Tabs. A screen shows an edit at
 * once, and an older push does not undo it.
 */
export interface TabEdits {
  /**
   * Each edit resolves when the Host has it, and rejects with its refusal.
   * While the Host does not answer, the edit waits.
   *
   * `open` answers the id of the Tab that shows the page: another Tab than the
   * one asked for, when a client opened the page there first.
   */
  open(window: string, tab: OpenedTab): Promise<TabId>;
  navigate(window: string, tab: TabId, url: string, title: string): Promise<void>;
  retitle(window: string, tab: TabId, url: string, title: string): Promise<void>;
  /** `entry` names this Close, for `reopen`. */
  close(window: string, tabs: readonly TabId[], entry: ClosedEntryId): Promise<void>;
  /** Brings back every Tab of the Close `entry`, each at its old place. */
  reopen(window: string, entry: ClosedEntryId): Promise<void>;
  state(): TabEditsState;
  subscribe(listener: () => void): () => void;
}

export type SendTabEdit = (window: string, edit: TabEdit, request: RequestId) => Promise<unknown>;

const SLOW_MS = 1000;

/**
 * An answered list gives way to the push that has it. The Host pushes within
 * a second or two, and a tmux server that started again counts from 0, so an
 * old answer must not stand for ever.
 */
const ANSWER_STANDS_MS = 10_000;

export function createTabEdits(send: SendTabEdit, clock: Clock = systemClock): TabEdits {
  let state: TabEditsState = { pending: [], answered: new Map(), waiting: 0 };
  const slow = new Set<RequestId>();
  const listeners = new Set<() => void>();
  const become = (next: Partial<TabEditsState>) => {
    const pending = next.pending ?? state.pending;
    state = { ...state, ...next, waiting: pending.filter((edit) => slow.has(edit.request)).length };
    listeners.forEach((listener) => listener());
  };
  const answer = (window: string, tabs: AnsweredTabs) => {
    if (tabs.revision < (state.answered.get(window)?.revision ?? 0)) return;
    clock.after(ANSWER_STANDS_MS, () => {
      if (state.answered.get(window) !== tabs) return;
      become({ answered: new Map([...state.answered].filter(([id]) => id !== window)) });
    });
    become({ answered: new Map(state.answered).set(window, tabs) });
  };

  /** Answers the Tab that the Host has in place of each one that an `open` asked for. */
  const make = async (window: string, edit: TabEdit): Promise<ReadonlyMap<TabId, TabId>> => {
    const request = newRequestId();
    const timer = clock.after(SLOW_MS, () => {
      slow.add(request);
      become({});
    });
    become({ pending: [...state.pending, { request, window, edit }] });
    try {
      const { lists, instead } = parseEditedTabs(await send(window, edit, request));
      for (const [id, list] of lists) answer(id, list);
      return instead;
    } finally {
      clock.cancel(timer);
      slow.delete(request);
      become({ pending: state.pending.filter((each) => each.request !== request) });
    }
  };

  return {
    async open(window, tab) {
      return (await make(window, { open: { tabs: [tab] } })).get(tab.id) ?? tab.id;
    },
    async navigate(window, tab, url, title) {
      await make(window, { navigate: { tab, url, title } });
    },
    async retitle(window, tab, url, title) {
      await make(window, { retitle: { tab, url, title } });
    },
    async close(window, tabs, entry) {
      await make(window, { close: { tabs, entry } });
    },
    async reopen(window, entry) {
      await make(window, { reopen: { entry } });
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function newClosedEntry(): ClosedEntryId {
  return newRequestId() as string as ClosedEntryId;
}

/** The pushed Tabs of each Window with the phone's edits on top. */
export function tabsWithEdits(pushed: ReadonlyMap<string, BrowserTabs>, { pending, answered }: TabEditsState): ReadonlyMap<string, BrowserTabs> {
  if (pending.length === 0 && answered.size === 0) return pushed;
  const reopened = new Set(pending.flatMap(({ edit }) => ('reopen' in edit ? [edit.reopen.entry] : [])));
  // A Close that waits with its own Undo behind it changes nothing in the end.
  const left = pending.filter(({ edit }) => !('close' in edit && reopened.has(edit.close.entry)));
  return new Map([...pushed].map(([window, list]): [string, BrowserTabs] => {
    if (list.kind === 'unknown') return [window, list];
    const answer = answered.get(window);
    const active = list.tabs.find((tab) => tab.active)?.id;
    const tabs = answer && answer.revision > (list.revision ?? 0)
      ? answer.tabs.map((tab) => ({ ...tab, active: tab.id === active }))
      : list.tabs;
    return [window, { ...list, tabs: left.filter((each) => each.window === window).reduce((list, each) => applyTabEdit(list, each.edit, (tab): BrowserTab => ({ ...tab, active: false })), tabs) }];
  }));
}

interface EditedTabs {
  readonly lists: readonly (readonly [string, AnsweredTabs])[];
  /** By the id that an `open` asked for: the Tab that shows its page already. */
  readonly instead: ReadonlyMap<TabId, TabId>;
}

/** The Host's answer to an edit. An answer that the phone cannot read costs only the wait for the next push. */
function parseEditedTabs(json: unknown): EditedTabs {
  try {
    const edited = object(object(json, 'answer').edited_tabs, 'edited_tabs');
    const instead = Object.entries(object(edited.opened ?? {}, 'opened'))
      .map(([asked, id]) => [tabId(asked), tabId(string(id, `opened.${asked}`))] as const);
    const lists = Object.entries(object(edited.windows, 'windows')).map(([window, value]) => {
      const list = object(value, window);
      return [window, {
        revision: number(list.revision, `${window}.revision`),
        tabs: array(list.tabs, `${window}.tabs`).map((each, index) => {
          const at = `${window}.tabs[${index}]`;
          const tab = object(each, at);
          return { id: tabId(string(tab.id, `${at}.id`)), url: string(tab.url, `${at}.url`), title: string(tab.title, `${at}.title`) };
        }),
      }] as const;
    });
    return { lists, instead: new Map(instead) };
  } catch (error) {
    say(`could not read the answer to an edit of Browser Tabs: ${describeError(error)}`);
    return { lists: [], instead: new Map() };
  }
}

const everyHost = new Map<string, TabEdits>();

/** The edits of one saved Host. They live as long as the app, so an edit outlives the screen that made it. */
export function tabEditsOf(hostId: string): TabEdits {
  let edits = everyHost.get(hostId);
  if (!edits) {
    edits = createTabEdits(async (window, edit, request) => {
      const host = findEnabledHost(await deviceHostStore().load(), hostId);
      if (!host) throw new Error('This Host is no longer saved.');
      return outboxOf(host).send({
        kind: 'edit-tabs',
        target: window,
        write: environmentRequest({ command: { edit_tabs: { edits: [edit] } }, target: { window }, request }),
        via: hostDoor(appConnections()),
      });
    });
    everyHost.set(hostId, edits);
  }
  return edits;
}
