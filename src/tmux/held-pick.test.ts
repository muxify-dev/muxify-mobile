import { paneToward } from './held-pick';
import type { Pane } from './tmux-client';

const cell = (index: number, left: number, top: number): Pane => ({
  index, left, top, id: `%${index}`, command: 'zsh', active: index === 0, path: '/', width: 10, height: 5,
});

it.each([
  ['right', '%2'], ['left', '%1'], ['up', '%4'], ['down', '%4'],
] as const)('uses the last Layout for a pick %s, wrapping at its edge', (direction, expected) => {
  const activePane = cell(0, 11, 0);
  const panes = [activePane, cell(1, 0, 0), cell(2, 22, 0), cell(3, 0, 6), cell(4, 11, 6), cell(5, 22, 6)];
  expect(paneToward({ windows: [], panes, activePane }, direction)?.id).toBe(expected);
});

it('does not guess where a Pane is when the last Layout is missing', () => {
  const activePane = { ...cell(0, 0, 0), width: 0 };
  expect(paneToward({ windows: [], panes: [activePane, cell(1, 1, 0)], activePane }, 'right')).toBeUndefined();
});
