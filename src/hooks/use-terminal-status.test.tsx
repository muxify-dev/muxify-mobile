import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Cover } from '@/domain/cover';
import type { Link } from '@/tmux/link-watch';

import { useTerminalStatus } from './use-terminal-status';

const reconnecting: Cover = { kind: 'content', says: { kind: 'link' } };
const down: Link = { kind: 'down', since: 0, tries: 1, retryAt: 0 };
const run = jest.fn();
let tree: ReactTestRenderer;
let status: ReturnType<typeof useTerminalStatus>;
function Screen({ link = down, cover = reconnecting }: { link?: Link; cover?: Cover }) {
  const line = useTerminalStatus('host', 'Dev Host', link, cover, run, false);
  React.useLayoutEffect(() => { status = line; });
  return null;
}
beforeEach(() => {
  jest.useFakeTimers({ now: 0 });
  run.mockClear();
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});
it('keeps the normal title for ten seconds and reports each later stage', () => {
  const at = (now: number) => {
    jest.setSystemTime(now);
    act(() => tree.update(<Screen />));
    return status?.text;
  };
  act(() => { tree = create(<Screen />); });
  expect(at(9999)).toBeUndefined();
  expect(at(10000)).toBe('Reconnecting');
  expect(at(18000)).toBe('Host not answering');
  expect(at(60000)).toBe('No answer · Try now');
  const retry = status?.kind === 'problem' && status.more.actions[0]?.onPress;
  if (!retry) throw new Error('Try now missing');
  act(() => { retry(); retry(); });
  expect(run).toHaveBeenCalledTimes(1);
  expect(status?.text).toBe('Trying now…');
  act(() => { jest.advanceTimersByTime(8000); });
  expect(status?.text).toBe('Still trying…');
  act(() => tree.update(<Screen link={{ kind: 'up' }} cover={{ kind: 'none' }} />));
  expect(status).toBeUndefined();
});
it('keeps a quick retry visible for a second after the link returns', () => {
  jest.setSystemTime(60000);
  act(() => { tree = create(<Screen />); });
  act(() => { if (status?.kind === 'problem') status.more.actions[0]!.onPress(); });
  act(() => tree.update(<Screen link={{ kind: 'up' }} cover={{ kind: 'none' }} />));
  act(() => { jest.advanceTimersByTime(999); });
  expect(status?.text).toBe('Trying now…');
  act(() => { jest.advanceTimersByTime(1); });
  expect(status).toBeUndefined();
});
