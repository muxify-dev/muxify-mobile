export { createControlParser } from '@/tmux/native-control';

/** What the parser makes of the stream. */
export type ControlEvent =
  /**
   * A reply block, complete. `ok` is false when tmux answered `%error`.
   *
   * `mine` is false when tmux wrote the block for itself: the attach, or a
   * hook that ran in this client's queue, such as a foreground `run-shell` on
   * `after-select-pane`. Such a block answers no line the phone wrote. tmux
   * 3.8 writes flags 1 only for a command from the control client's own line
   * (`cmd-queue.c:594`). A `%begin` with no flags field counts as the phone's.
   */
  | { kind: 'reply'; id: number; ok: boolean; mine: boolean; lines: Uint8Array[]; retryAfterMs?: number }
  | { kind: 'activity' | 'paused'; pane: string }
  /** Bytes a Pane wrote. The only event on the hot path. */
  | { kind: 'output'; pane: string; bytes: Uint8Array }
  | { kind: 'layout-change'; window: string; layout: string; visibleLayout: string; flags: string }
  | { kind: 'session-changed'; session: string; name: string }
  | { kind: 'session-renamed'; session: string; name: string }
  | { kind: 'session-window-changed'; session: string; window: string }
  | { kind: 'sessions-changed' }
  | { kind: 'window-add'; window: string }
  | { kind: 'window-close'; window: string }
  | { kind: 'window-renamed'; window: string; name: string }
  | { kind: 'window-pane-changed'; window: string; pane: string }
  | { kind: 'pane-mode-changed'; pane: string }
  /**
   * A Window outside the attached Session. Muxify keeps them apart from the
   * linked ones because an add is none of its business — but a close is: tmux
   * unlinks a Window from its Session before killing it, so the Window that
   * just vanished from under the user arrives as `%unlinked-window-close`.
   */
  | { kind: 'unlinked-window-add'; window: string }
  | { kind: 'unlinked-window-close'; window: string }
  | { kind: 'unlinked-window-renamed'; window: string; name: string }
  | { kind: 'client-detached'; client: string }
  /**
   * Another Client went into a Session, by attaching or switching. tmux tells
   * the Client that moved `%session-changed` instead, so this is never the
   * phone's own.
   */
  | { kind: 'client-session-changed'; client: string; session: string; name: string }
  /** The control client is finished. Nothing more will arrive. */
  | { kind: 'exit'; reason: string }
  /**
   * A line that is not part of the protocol at all.
   *
   * tmux never writes one: outside a reply block every line it produces starts
   * with `%`. So anything arriving here came up the channel from somewhere
   * else — which, for a shell channel with no pty, means stderr. That is where
   * `tmux: command not found` and a failing `tmux -C attach` write, and it is
   * the most useful thing a Connection that never opened has to say. Dropped
   * silently until it was measured; see ADR 0007.
   */
  | { kind: 'notice'; text: string };

export interface ControlParser {
  /** Reads whatever has arrived, and returns every event it completed. */
  push(bytes: Uint8Array): ControlEvent[];
  capture?(pane: string, tag: number, cols: number, rows: number, cursor: boolean, stateCommand: string): string;
  surface?(pane: string, tag: number, live: boolean, cursor: boolean): void;
  drawn?(tag: number): Promise<boolean>;
}

/** The Surface or its grid changed before the captured screen could draw. */
export class SurfaceChanged extends Error {
  constructor() {
    super('The Pane is waiting for its Surface');
  }
}
