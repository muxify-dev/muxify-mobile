/** The two ways the Terminal Screen shows a Pane. */
export type PaneView = 'chat' | 'terminal';

/** The other view of a Pane. */
export function otherView(view: PaneView): PaneView {
  return view === 'chat' ? 'terminal' : 'chat';
}

export interface ChatViewChoices {
  /**
   * The view an Agent's Pane shows: its own choice when the user made one,
   * else `fallback`, the view the setting opens Agents in.
   */
  viewOf(hostId: string, paneId: string, fallback: PaneView): PaneView;
  choose(hostId: string, paneId: string, view: PaneView): void;
  /** Hears each choice. Answers the way to stop hearing. */
  subscribe(listener: () => void): () => void;
}

/**
 * The user's choice of view for each Pane, kept in memory for the process and
 * never saved (ADR 0045). A choice belongs to one Host and one Pane: tmux
 * numbers Panes per server, so the Host id is part of the key.
 */
export function createChatViewChoices(): ChatViewChoices {
  const chosen = new Map<string, PaneView>();
  const listeners = new Set<() => void>();
  const key = (hostId: string, paneId: string) => `${hostId}\u0000${paneId}`;
  return {
    viewOf: (hostId, paneId, fallback) => chosen.get(key(hostId, paneId)) ?? fallback,
    choose(hostId, paneId, view) {
      if (chosen.get(key(hostId, paneId)) === view) return;
      chosen.set(key(hostId, paneId), view);
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The app's choices: one for the process. */
export const chatViewChoices = createChatViewChoices();
