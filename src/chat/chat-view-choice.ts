/** The two ways the Terminal Screen shows a Pane. */
export type PaneView = 'chat' | 'terminal';

/** The other view of a Pane. */
export function otherView(view: PaneView): PaneView {
  return view === 'chat' ? 'terminal' : 'chat';
}

export interface ChatViewChoices {
  /**
   * The view the Pane shows. Its own choice when the user made one. With none,
   * the Chat View for a Pane where an Agent runs, and the Terminal View for
   * any other (ADR 0043).
   */
  viewOf(hostId: string, paneId: string, hasAgent: boolean): PaneView;
  choose(hostId: string, paneId: string, view: PaneView): void;
  /** Hears each choice. Answers the way to stop hearing. */
  subscribe(listener: () => void): () => void;
  /** A number that changes with every choice, for `useSyncExternalStore`. */
  version(): number;
}

/**
 * The user's choice of view for each Pane, kept in memory for the process and
 * never saved (ADR 0043). A choice belongs to one Host and one Pane: tmux
 * numbers Panes per server, so the Host id is part of the key.
 */
export function createChatViewChoices(): ChatViewChoices {
  const chosen = new Map<string, PaneView>();
  const listeners = new Set<() => void>();
  let version = 0;
  const key = (hostId: string, paneId: string) => `${hostId}\u0000${paneId}`;
  return {
    viewOf: (hostId, paneId, hasAgent) => chosen.get(key(hostId, paneId)) ?? (hasAgent ? 'chat' : 'terminal'),
    choose(hostId, paneId, view) {
      if (chosen.get(key(hostId, paneId)) === view) return;
      chosen.set(key(hostId, paneId), view);
      version += 1;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
  };
}

/** The app's choices: one for the process. */
export const chatViewChoices = createChatViewChoices();
