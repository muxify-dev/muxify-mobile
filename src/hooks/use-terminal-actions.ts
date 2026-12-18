import { useCallback } from 'react';

import { busy } from '@/composer/composer';
import { confirmRunLines } from '@/lib/confirm-run-lines';
import { describeError } from '@/lib/describe-error';
import { shellWord } from '@/lib/shell-word';
import type { Attach, Paste } from '@/tmux/attach';
import type { AttachHolder } from '@/tmux/attach-holder';

import { TargetGone, type Raise } from './use-raised-notices';
import type { ShownVerbs } from './use-shown-verbs';

/** The tmux verbs of the menu: the words of a failure, the Header's words while they run, and whether they act on the active Pane or only on its Session. */
const MENU_VERBS = {
  'split-right': { label: 'split the Pane', doing: 'Splitting the Pane', run: (on: Attach) => on.split('right'), onPane: true },
  'split-down': { label: 'split the Pane', doing: 'Splitting the Pane', run: (on: Attach) => on.split('down'), onPane: true },
  'new-window': { label: 'add a Window', doing: 'Adding a Window', run: (on: Attach) => on.newWindow(), onPane: false },
} as const;

export type MenuVerb = keyof typeof MENU_VERBS;

/**
 * The Terminal Screen's actions from its menu that end in an Event when they
 * fail. No sheet is open to show the failure, so the Event does, and its Try
 * again runs the action again on what the user first asked for.
 */
export function useTerminalActions({ attach, holder, goHome, showVerb, raise }: {
  attach: Attach | null;
  holder: AttachHolder;
  goHome: () => void;
  showVerb: ShownVerbs['showVerb'];
  raise: Raise;
}) {
  const disconnect = useCallback(() => {
    void raise.attempt(() => holder.disconnect().then(goHome), (error) => ({ title: 'Could not disconnect', reason: describeError(error) }));
  }, [holder, goHome, raise]);

  /** A tmux verb, on the Session and the Pane that are active now. Its Try again runs there again, wherever the user went since. */
  const runVerb = useCallback((id: MenuVerb) => {
    if (!attach) return;
    const { label, doing, run, onPane } = MENU_VERBS[id];
    const { sessionName, topology } = attach.state();
    const target = { attach, session: sessionName, pane: onPane ? topology.activePane?.id : undefined };
    void raise.attempt(
      () => showVerb(doing, async () => {
        aimAt(holder, target);
        await run(attach);
      }),
      (error) => ({ title: `Could not ${label}`, reason: describeError(error) }),
    );
  }, [attach, holder, showVerb, raise]);

  /**
   * Paste Path from the Go to sheet: the path goes into the active Pane, and
   * nothing is sent. The Terminal View types it at the prompt through the
   * Outbox, as one shell word. The Chat View puts it in the Pane's Composer
   * Draft, after the text the Draft has.
   */
  const pastePath = useCallback((path: string, view: 'terminal' | 'chat') => {
    if (!attach) return;
    const paneId = attach.state().topology.activePane?.id;
    if (view === 'chat') {
      const draft = paneId === undefined ? null : attach.composer.draft(paneId);
      if (paneId === undefined || draft === null) return;
      // A Draft that sends or uploads takes no edit.
      if (busy(draft)) {
        raise.fail({ title: 'Could not paste the path', reason: 'The Composer is sending its message.' });
        return;
      }
      attach.composer.edit(paneId, draft.text === '' || /\s$/.test(draft.text) ? draft.text + path : `${draft.text} ${path}`);
      return;
    }
    const destination = () => {
      const live = attach.state();
      return holder.current() === attach && live.typing.kind === 'open' && paneId !== undefined &&
        live.topology.activePane?.id === paneId ? attach : null;
    };
    const paste = () => void pasteInto(destination, raise, async () => ({ kind: 'text', text: shellWord(path) }), paste);
    paste();
  }, [attach, holder, raise]);

  return { disconnect, runVerb, pastePath };
}

/**
 * Before a menu verb runs, and again before its Try again: the Attach must
 * still be on the Session the user asked on, with the Pane active. A Pane
 * that is still in the Window becomes active again. A Session the Terminal
 * left or a Pane that is gone throws `TargetGone`, so a verb never lands
 * somewhere the user did not ask for.
 */
function aimAt(holder: AttachHolder, { attach, session, pane }: { attach: Attach; session: string; pane: string | undefined }): void {
  const now = attach.state();
  if (holder.current() !== attach || now.sessionName !== session) throw new TargetGone(`The Terminal is no longer on ${session}.`);
  if (pane === undefined || now.topology.activePane?.id === pane) return;
  if (!now.topology.panes.some((each) => each.id === pane)) throw new TargetGone('The Pane is gone.');
  attach.selectPane(pane);
}

/**
 * Pastes what `read` gives into the Pane that `destination` names, and says
 * so when it cannot, as an Event, with `tryAgain` when the paste can run
 * again. An empty text pastes nothing. A staged image is let go afterwards.
 */
export async function pasteInto(destination: () => Attach | null, raise: Pick<Raise, 'fail'>, read: () => Promise<Paste>, tryAgain?: () => void): Promise<void> {
  try {
    const content = await read();
    try {
      if (content.kind === 'text' && content.text === '') return;
      const target = destination();
      if (!target) throw new Error('The Pane does not take keys now.');
      await target.paste(content, confirmRunLines);
    } finally {
      if (content.kind === 'image') content.file.dispose();
    }
  } catch (error) {
    raise.fail({ title: 'Could not paste', reason: describeError(error), tryAgain });
  }
}
