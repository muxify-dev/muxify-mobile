import cases from '@/ssh/__fixtures__/tab-edit-cases.json';

import { applyTabEdit, type OpenedTab, type TabEdit } from './window-tabs';

/** The edits that the phone sends. The Host alone keeps the closed Tabs, so a case with them is the Host's. */
const SENT = ['open', 'close', 'navigate', 'retitle'];
const shared = (cases.cases as { name: string; tabs: OpenedTab[]; edit: object; expected: OpenedTab[]; closed?: unknown }[])
  .filter((each) => each.closed === undefined && SENT.includes(Object.keys(each.edit)[0]!));

it('knows cases of each edit that the phone sends', () => {
  expect(new Set(shared.map((each) => Object.keys(each.edit)[0]))).toEqual(new Set(SENT));
});

it.each(shared)('does as the desktop does: $name', ({ tabs, edit, expected }) => {
  expect(applyTabEdit(tabs, edit as TabEdit, (tab) => tab)).toEqual(expected);
});
