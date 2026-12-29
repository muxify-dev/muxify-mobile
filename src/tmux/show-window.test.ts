import type { Clock } from '@/lib/clock';

import { showWindow, type WindowShower } from './show-window';

type Row = { id: string; index: number; active: boolean };

function attachWith(initial: Row[]) {
  let windows = initial;
  const listeners = new Set<() => void>();
  const attach = {
    state: () => ({ topology: { windows } }),
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    refreshTopology: jest.fn(),
    selectWindow: jest.fn(async () => 'now' as const),
  };
  return { attach: attach as unknown as WindowShower & typeof attach, push: (next: Row[]) => { windows = next; listeners.forEach((listener) => listener()); } };
}

it('selects a Window of the Topology that is not shown', async () => {
  const { attach } = attachWith([{ id: '@1', index: 0, active: true }, { id: '@7', index: 4, active: false }]);
  await expect(showWindow(attach, '@7')).resolves.toBe(true);
  expect(attach.selectWindow).toHaveBeenCalledWith('@7');
});

it('waits for a Window the Host just made to reach the Topology', async () => {
  const { attach, push } = attachWith([{ id: '@1', index: 0, active: true }]);
  const shown = showWindow(attach, '@7');
  expect(attach.refreshTopology).toHaveBeenCalled();
  push([{ id: '@1', index: 0, active: false }, { id: '@7', index: 1, active: false }]);
  await expect(shown).resolves.toBe(true);
  expect(attach.selectWindow).toHaveBeenCalledWith('@7');
});

it('leaves the Session as it is when the Window never arrives', async () => {
  const { attach } = attachWith([{ id: '@1', index: 0, active: true }]);
  const fire: (() => void)[] = [];
  const clock: Clock = { now: () => 0, after: (_ms, run) => { fire.push(run); return null; }, cancel: () => {} };
  const shown = showWindow(attach, '@7', 3000, clock);
  fire.forEach((run) => run());
  await expect(shown).resolves.toBe(false);
  expect(attach.selectWindow).not.toHaveBeenCalled();
});
