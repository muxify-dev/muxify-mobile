import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { usePaneView, type PaneViewState } from './use-pane-view';

let mockAgent: string | null = 'claude';
const mockWatches: boolean[] = [];

jest.mock('./use-conversation', () => ({
  paneHasAgent: (feed: { kind: string; conversation?: { agent: string | null } }) => feed.kind === 'following' && feed.conversation?.agent !== null,
  useConversation: (_host: string, _target: unknown, options: { watch: boolean }) => {
    mockWatches.push(options.watch);
    return { feed: { kind: 'following', conversation: { agent: mockAgent }, statusSince: 0 }, server: null, addOlder: () => {} };
  },
}));

let renderer: ReactTestRenderer;
let state: PaneViewState;
function Probe({ pane, fallback = 'chat' }: { pane: string; fallback?: 'chat' | 'terminal' }) {
  const value = usePaneView('h1', pane, true, fallback);
  useEffect(() => { state = value; });
  return null;
}
const show = (pane: string) => act(async () => { renderer = create(<Probe pane={pane} />); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockAgent = 'claude';
  mockWatches.length = 0;
});
afterEach(() => act(async () => renderer?.unmount()));

describe('the view of the active Pane', () => {
  it("opens an Agent's Pane in the Terminal View while the setting is off, and still switches it to the Chat View", async () => {
    await act(async () => { renderer = create(<Probe pane="%40" fallback="terminal" />); });
    expect(state).toMatchObject({ view: 'terminal', chatShown: false });
    await act(async () => state.switchView());
    expect(state).toMatchObject({ view: 'chat', chatShown: true });
  });

  it('is the Chat View for a Pane with an Agent, and switches to the Terminal View and back', async () => {
    await show('%10');
    expect(state).toMatchObject({ view: 'chat', chatShown: true });
    await act(async () => state.switchView());
    expect(state).toMatchObject({ view: 'terminal', chatShown: false });
    await act(async () => state.switchView());
    expect(state).toMatchObject({ view: 'chat', chatShown: true });
  });

  it('has no view, and so no switch, for a Pane with no Agent', async () => {
    mockAgent = null;
    await show('%11');
    expect(state).toMatchObject({ view: null, chatShown: false });
    await act(async () => state.switchView());
    expect(state.view).toBeNull();
  });

  it('watches only while the Chat View shows the Pane', async () => {
    await show('%12');
    expect(mockWatches[mockWatches.length - 1]).toBe(true);
    await act(async () => state.switchView());
    expect(mockWatches[mockWatches.length - 1]).toBe(false);
  });
});
