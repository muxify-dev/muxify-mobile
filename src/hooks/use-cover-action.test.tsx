import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CoverAction } from '@/domain/cover';
import type { Attach } from '@/tmux/attach';

import { useCoverAction } from './use-cover-action';
import type { RouteSessionState } from './use-route-session';

/**
 * Choose a Session asks for the Topic of the Session that stopped: the
 * Attach's Topic when there is an Attach, else the Topic the cold start asked
 * for. `use-title-sheet.ts` decides from that Topic what opens.
 */

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({}) }));

const chooseSession = jest.fn();
let renderer: ReactTestRenderer;
const runRef: { current: ((action: CoverAction) => void) | null } = { current: null };

const opening = (topicId: string | null) => ({ topicId, lookup: null, tryAgain: () => {} }) as unknown as RouteSessionState;
const attachIn = (topic: string | null) => ({ state: () => ({ topic: topic ? { id: topic } : null }) }) as unknown as Attach;

function Screen({ attach, asked, seenRef }: { attach: Attach | null; asked: string | null; seenRef: typeof runRef }) {
  const run = useCoverAction({ opening: opening(asked), attach, hostId: 'host', chooseSession, say: () => {} });
  React.useEffect(() => { seenRef.current = run; });
  return null;
}

async function choose(attach: Attach | null, asked: string | null) {
  await act(async () => { renderer = create(<Screen attach={attach} asked={asked} seenRef={runRef} />); });
  runRef.current!('choose-session');
}

beforeEach(() => {
  jest.clearAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); });

it('asks for the Topic of the Attach whose Session ended', async () => {
  await choose(attachIn('bay'), 'old');

  expect(chooseSession).toHaveBeenCalledWith('bay');
});

it('asks for no Topic when the Session that ended was in none, whatever the cold start asked for', async () => {
  await choose(attachIn(null), 'old');

  expect(chooseSession).toHaveBeenCalledWith(null);
});

it('asks for the Topic of the cold start before there is an Attach', async () => {
  await choose(null, 'bay');

  expect(chooseSession).toHaveBeenCalledWith('bay');
});
