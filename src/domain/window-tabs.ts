/**
 * A Window's Browser Tabs and the edits that change them, as the Host stores
 * them (desktop ADR 0148). An edit names its Tabs by id, so it means the same
 * on a list that another client changed first.
 */

import { matchKey } from '@/browser/match-key';

/** The id of one Browser Tab, a UUID that every client of the Host sees. */
export type TabId = string & { readonly __brand: 'TabId' };

/** Reads an id. Swift writes a UUID in capitals and the phone makes it in small letters, so every id is read as the same text. */
export function tabId(text: string): TabId {
  return text.toLowerCase() as TabId;
}

/** The id that a client gives one Close, by which the Host keeps its Tabs. */
export type ClosedEntryId = string & { readonly __brand: 'ClosedEntryId' };

/** A Tab as a client opens it. */
export interface OpenedTab {
  readonly id: TabId;
  readonly url: string;
  readonly title: string;
}

/** One change of a Window's Tabs, as MuxifyCore's `TabEdit` has it on the wire. */
export type TabEdit =
  /** Puts Tabs at `at`, else at the end. A Tab whose page the Window shows already is not opened, except with `again`. */
  | { readonly open: { readonly tabs: readonly OpenedTab[]; readonly at?: number; readonly again?: boolean } }
  | { readonly close: { readonly tabs: readonly TabId[]; readonly entry: ClosedEntryId } }
  /** Brings back every Tab of one Close at its old place. Changes nothing when another client was first. */
  | { readonly reopen: { readonly entry: ClosedEntryId } }
  | { readonly navigate: { readonly tab: TabId; readonly url: string; readonly title: string } }
  /** The title of a page, only while the Tab still has that page. */
  | { readonly retitle: { readonly tab: TabId; readonly url: string; readonly title: string } };

/** What an edit reads and changes of a Tab. A Tab of a Host that takes no edits has no id. */
interface EditedTab {
  readonly id?: TabId;
  readonly url: string;
  readonly title: string;
}

/**
 * The Tabs after an edit. An edit of a Tab that is gone changes nothing. A
 * `reopen` changes nothing here: only the Host keeps the Tabs of a Close.
 */
export function applyTabEdit<T extends EditedTab>(tabs: readonly T[], edit: TabEdit, make: (tab: OpenedTab) => T): T[] {
  if ('reopen' in edit) return [...tabs];
  if ('close' in edit) return tabs.filter((tab) => tab.id === undefined || !edit.close.tabs.includes(tab.id));
  if ('open' in edit) {
    const after = [...tabs];
    let place = Math.min(Math.max(edit.open.at ?? tabs.length, 0), tabs.length);
    for (const tab of edit.open.tabs) {
      if (after.some((each) => each.id === tab.id || (!edit.open.again && matchKey(each.url) === matchKey(tab.url)))) continue;
      after.splice(place, 0, make(tab));
      place += 1;
    }
    return after;
  }
  if ('navigate' in edit) {
    const { tab: id, url, title } = edit.navigate;
    return tabs.map((tab) => (tab.id === id ? { ...tab, url, title } : tab));
  }
  const { tab: id, url, title } = edit.retitle;
  return tabs.map((tab) => (tab.id === id && tab.url === url ? { ...tab, title } : tab));
}
