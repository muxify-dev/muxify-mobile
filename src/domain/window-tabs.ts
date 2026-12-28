/**
 * A Window's Browser Tabs and the edits that change them, as the Host stores
 * them (desktop ADR 0148). An edit names its Tabs by id, so it means the same
 * on a list that another client changed first.
 */

/** The id of one Browser Tab, a UUID that every client of the Host sees. */
export type TabId = string & { readonly __brand: 'TabId' };

/** The id that a client gives one Close, by which the Host keeps its Tabs. */
export type ClosedEntryId = string & { readonly __brand: 'ClosedEntryId' };

/** One change of a Window's Tabs, as MuxifyCore's `TabEdit` has it on the wire. */
export type TabEdit = { readonly close: { readonly tabs: readonly TabId[]; readonly entry: ClosedEntryId } };

/** The Tabs after an edit. An edit of a Tab that is gone changes nothing. */
export function applyTabEdit<T extends { readonly id?: TabId }>(tabs: readonly T[], edit: TabEdit): T[] {
  return tabs.filter((tab) => tab.id === undefined || !edit.close.tabs.includes(tab.id));
}
