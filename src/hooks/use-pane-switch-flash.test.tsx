import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createTestClock } from '@/lib/test-clock';

import { PANE_SWITCH_FLASH_MS, usePaneSwitchFlash } from './use-pane-switch-flash';

const clock = createTestClock();
let renderer: ReactTestRenderer;
let shown = false;

interface Props { pane: string; panes: number; arrived: boolean }

function Probe({ pane, panes, arrived }: Props) {
  const value = usePaneSwitchFlash(pane, panes, arrived, clock);
  useEffect(() => { shown = value; });
  return null;
}

function show(pane: string, panes = 3, arrived = true) {
  act(() => {
    const element = <Probe pane={pane} panes={panes} arrived={arrived} />;
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}

const wait = (ms: number) => act(() => clock.advance(ms));

afterEach(() => {
  act(() => renderer.unmount());
  renderer = undefined as unknown as ReactTestRenderer;
});

it('does not show for the first Pane it learns of', () => {
  show('', 0, false);
  show('%1');
  expect(shown).toBe(false);
});

it('shows after a switch and goes 1.5 s after the last one', () => {
  show('%1');
  show('%2');
  expect(shown).toBe(true);
  wait(PANE_SWITCH_FLASH_MS - 100);
  show('%1');
  wait(PANE_SWITCH_FLASH_MS - 100);
  expect(shown).toBe(true);
  wait(100);
  expect(shown).toBe(false);
});

it('counts a change across a Topology that names no Pane', () => {
  show('%1');
  show('', 0);
  show('%4');
  expect(shown).toBe(true);
});

it('does not show in a Window with one Pane', () => {
  show('%1');
  show('%5', 1);
  expect(shown).toBe(false);
});

it('does not take the Pane a reconnect arrives on for a switch', () => {
  show('%1');
  show('%1', 3, false);
  show('%2', 3, false);
  show('%2');
  expect(shown).toBe(false);
});
