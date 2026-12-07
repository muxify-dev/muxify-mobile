import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { UNDECIDED_LIMIT_MS, usePaneView, type PaneViewState } from './use-pane-view';

let mockAgent: string | null = 'claude';
let mockWaiting = false;
const mockWatches: boolean[] = [];

jest.mock('./use-conversation', () => ({
  paneHasAgent: (feed: { kind: string; conversation?: { agent: string | null } }) => feed.kind === 'following' && feed.conversation?.agent !== null,
  useConversation: (_host: string, _target: unknown, options: { watch: boolean }) => {
    mockWatches.push(options.watch);
    const feed = mockWaiting ? { kind: 'waiting' } : { kind: 'following', conversation: { agent: mockAgent }, statusSince: 0 };
    return { feed, server: null, addOlder: () => {} };
  },
}));

let renderer: ReactTestRenderer;
let state: PaneViewState;
function Probe({ pane, fallback = 'chat', active = true, agentKnown = false }: {
  pane: string; fallback?: 'chat' | 'terminal'; active?: boolean; agentKnown?: boolean;
}) {
  const value = usePaneView('h1', pane, active, fallback, agentKnown);
  useEffect(() => { state = value; });
  return null;
}
const show = (pane: string) => act(async () => { renderer = create(<Probe pane={pane} />); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockAgent = 'claude';
  mockWaiting = false;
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

  describe('before the feed answers', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('is undecided, so the screen shows no terminal, and decides on the Chat View when the head says an Agent runs', async () => {
      mockWaiting = true;
      await show('%20');
      expect(state).toMatchObject({ undecided: true, view: null, chatShown: false });
      mockWaiting = false;
      await act(async () => renderer.update(<Probe pane="%20" />));
      expect(state).toMatchObject({ undecided: false, view: 'chat', chatShown: true });
    });

    it('is the Chat View at once for a Pane that the Topic names as an Agent\'s, and the Terminal View if the head then says no Agent runs', async () => {
      mockWaiting = true;
      await act(async () => { renderer = create(<Probe pane="%28" agentKnown />); });
      expect(state).toMatchObject({ undecided: false, view: 'chat', chatShown: true });
      mockWaiting = false;
      mockAgent = null;
      await act(async () => renderer.update(<Probe pane="%28" agentKnown />));
      expect(state).toMatchObject({ undecided: false, view: null, chatShown: false });
    });

    it('decides on the Terminal View when the head says no Agent runs', async () => {
      mockWaiting = true;
      await show('%21');
      mockWaiting = false;
      mockAgent = null;
      await act(async () => renderer.update(<Probe pane="%21" />));
      expect(state).toMatchObject({ undecided: false, view: null });
    });

    it('is not undecided where the setting opens Agents in the Terminal View: that view shows either way', async () => {
      mockWaiting = true;
      await act(async () => { renderer = create(<Probe pane="%22" fallback="terminal" />); });
      expect(state.undecided).toBe(false);
    });

    it('shows the Terminal View after the limit when the feed does not answer', async () => {
      mockWaiting = true;
      await show('%23');
      await act(async () => { jest.advanceTimersByTime(UNDECIDED_LIMIT_MS - 1); });
      expect(state.undecided).toBe(true);
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(state.undecided).toBe(false);
    });

    it('says the feed is late after the limit, in the Terminal View too', async () => {
      mockWaiting = true;
      await act(async () => { renderer = create(<Probe pane="%27" fallback="terminal" />); });
      expect(state.late).toBe(false);
      await act(async () => { jest.advanceTimersByTime(UNDECIDED_LIMIT_MS); });
      expect(state.late).toBe(true);
    });

    it('counts the limit only while the screen is active', async () => {
      mockWaiting = true;
      await act(async () => { renderer = create(<Probe pane="%24" active={false} />); });
      await act(async () => { jest.advanceTimersByTime(UNDECIDED_LIMIT_MS * 2); });
      await act(async () => renderer.update(<Probe pane="%24" />));
      expect(state.undecided).toBe(true);
    });

    it('waits again for a new Pane after one ran out of time', async () => {
      mockWaiting = true;
      await show('%25');
      await act(async () => { jest.advanceTimersByTime(UNDECIDED_LIMIT_MS); });
      await act(async () => renderer.update(<Probe pane="%26" />));
      expect(state.undecided).toBe(true);
    });
  });
});
