import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { applyTabEdit, type ClosedEntryId, type TabEdit, type TabId } from '@/domain/window-tabs';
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
  /** Resolves when the Host has the edit, and rejects with its refusal. While the Host does not answer, the edit waits. */
  close(window: string, tabs: readonly TabId[]): Promise<void>;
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

  return {
    async close(window, tabs) {
      const request = newRequestId();
      const edit: TabEdit = { close: { tabs, entry: newRequestId() as string as ClosedEntryId } };
      const timer = clock.after(SLOW_MS, () => {
        slow.add(request);
        become({});
      });
      become({ pending: [...state.pending, { request, window, edit }] });
      try {
        for (const [id, list] of parseEditedTabs(await send(window, edit, request))) answer(id, list);
      } finally {
        clock.cancel(timer);
        slow.delete(request);
        become({ pending: state.pending.filter((each) => each.request !== request) });
      }
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The pushed Tabs of each Window with the phone's edits on top. */
export function tabsWithEdits(pushed: ReadonlyMap<string, BrowserTabs>, { pending, answered }: TabEditsState): ReadonlyMap<string, BrowserTabs> {
  if (pending.length === 0 && answered.size === 0) return pushed;
  return new Map([...pushed].map(([window, list]): [string, BrowserTabs] => {
    if (list.kind === 'unknown') return [window, list];
    const answer = answered.get(window);
    const active = list.tabs.find((tab) => tab.active)?.id;
    const tabs = answer && answer.revision > (list.revision ?? 0)
      ? answer.tabs.map((tab) => ({ ...tab, active: tab.id === active }))
      : list.tabs;
    return [window, { ...list, tabs: pending.filter((each) => each.window === window).reduce((left, each) => applyTabEdit(left, each.edit), tabs) }];
  }));
}

/** The lists in the Host's answer. An answer that the phone cannot read costs only the wait for the next push. */
function parseEditedTabs(json: unknown): [string, AnsweredTabs][] {
  try {
    const windows = object(object(object(json, 'answer').edited_tabs, 'edited_tabs').windows, 'windows');
    return Object.entries(windows).map(([window, value]) => {
      const list = object(value, window);
      return [window, {
        revision: number(list.revision, `${window}.revision`),
        tabs: array(list.tabs, `${window}.tabs`).map((each, index) => {
          const at = `${window}.tabs[${index}]`;
          const tab = object(each, at);
          return { id: string(tab.id, `${at}.id`) as TabId, url: string(tab.url, `${at}.url`), title: string(tab.title, `${at}.title`) };
        }),
      }];
    });
  } catch (error) {
    say(`could not read the answer to an edit of Browser Tabs: ${describeError(error)}`);
    return [];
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
