import { useCallback, useMemo, useRef } from 'react';

import { busy } from '@/composer/composer';
import { confirmRunLines } from '@/lib/confirm-run-lines';
import { describeError } from '@/lib/describe-error';
import { shellWord } from '@/lib/shell-word';
import type { Placeholder } from '@/domain/pending-action';
import { takesKeys } from '@/domain/typing';
import type { VerbFate } from '@/outbox/verb-lane';
import type { Attach, Paste } from '@/tmux/attach';
import type { AttachHolder } from '@/tmux/attach-holder';
import { sessionSwitch } from '@/tmux/session-switch';
import { lastTopic } from '@/topics/topic-detail';

import { TargetGone, type Raise } from './use-raised-notices';
import { usePendingActions } from './use-pending-action';

/**
 * The tmux verbs of the menu: the words of a failure, the Placeholder that the
 * tap shows (D1), whether they act on the active Pane or only on its Session,
 * and how they run. `run` hears how tmux ended the verb, as the Attach does.
 */
const MENU_VERBS = {
  'split-right': {
    label: 'split the Pane', onPane: true,
    placeholder: (session: string): Placeholder => ({ kind: 'pane', session, direction: 'right' }),
    run: (on: Attach, onFate: (fate: VerbFate) => void) => on.split('right', onFate),
  },
  'split-down': {
    label: 'split the Pane', onPane: true,
    placeholder: (session: string): Placeholder => ({ kind: 'pane', session, direction: 'down' }),
    run: (on: Attach, onFate: (fate: VerbFate) => void) => on.split('down', onFate),
  },
  'new-window': {
    label: 'add a Window', onPane: false,
    placeholder: (session: string): Placeholder => ({ kind: 'window', session }),
    run: (on: Attach, onFate: (fate: VerbFate) => void) => on.newWindow(onFate),
  },
} as const;

export type MenuVerb = keyof typeof MENU_VERBS;

/** A verb that tmux has not answered yet, as the Terminal Screen draws it: a Placeholder, oldest first. */
export interface Making {
  target: string;
  placeholder: Extract<Placeholder, { kind: 'pane' | 'window' }>;
}

/**
 * The Terminal Screen's actions from its menu that end in an Event when they
 * fail. No sheet is open to show the failure, so the Event does, and its Try
 * again runs the action again on what the user first asked for.
 */
export function useTerminalActions({ attach, holder, goHome, raise }: {
  attach: Attach | null;
  holder: AttachHolder;
  goHome: () => void;
  raise: Raise;
}) {
  // One Pending Action for each tap: each has its own Target, so a second tap
  // is not ignored behind the first, and each tap has its own Placeholder.
  const { api, states, placeholders } = usePendingActions();
  const taps = useRef(0);
  const making = useMemo((): Making[] => {
    const list: Making[] = [];
    for (const [target, write] of states) {
      const placeholder = placeholders.get(target);
      if (write.kind === 'running' && (placeholder?.kind === 'pane' || placeholder?.kind === 'window')) list.push({ target, placeholder });
    }
    return list;
  }, [states, placeholders]);

  const origin = attach?.state();
  const sessionName = origin?.sessionName;
  // Settle renames the Session. The Topic can know its id before tmux reports it.
  const sessionId = origin?.sessionId ?? (origin?.topic
    ? lastTopic(origin.topic.view)?.sessions.find((session) => session.name === sessionName)?.id
    : undefined);
  const topicId = origin?.topic?.id;
  const disconnect = useCallback(() => {
    if (!attach) return;
    let started = false;
    void raise.attempt(async () => {
      if (sessionSwitch(holder).snapshot().phase !== 'idle') return;
      const held = holder.current();
      if (started && held === null) return goHome();
      if (held !== attach) return;
      const current = attach.state();
      // Stopping the Session can clear its tmux id before the Host replies.
      const sameSession = sessionId != null && current.sessionId !== null
        ? current.sessionId === sessionId
        : current.sessionName === sessionName;
      if (!sameSession || current.topic?.id !== topicId) return;
      started = true;
      await holder.disconnect();
      if (holder.current() === null) goHome();
    }, (error) => ({ title: 'Could not disconnect', reason: describeError(error) }));
  }, [attach, sessionName, sessionId, topicId, holder, goHome, raise]);

  /**
   * A tmux verb, on the Session and the Pane that are active now. Its Placeholder
   * shows in the frame of the tap and goes when tmux ends the verb. Its Try again
   * runs there again, wherever the user went since.
   */
  const runVerb = useCallback((id: MenuVerb) => {
    if (!attach) return;
    const { label, run, onPane, placeholder } = MENU_VERBS[id];
    const { sessionName, topology } = attach.state();
    const aim = { attach, session: sessionName, pane: onPane ? topology.activePane?.id : undefined };
    const go = () => {
      try {
        aimAt(holder, aim);
      } catch (error) {
        raise.fail({ title: `Could not ${label}`, reason: describeError(error) });
        return;
      }
      const target = `verb:${sessionName}:${(taps.current += 1)}`;
      void api.startAndReport(target, async (here) => {
        let fate: VerbFate;
        try {
          fate = await new Promise<VerbFate>((resolve, reject) => { run(attach, resolve).catch(reject); });
        } catch (error) {
          return here.refuse(describeError(error));
        }
        if (fate.kind === 'refused') here.refuse(fate.error);
      }, { placeholder: placeholder(sessionName) }).then((end) => {
        if (end?.kind === 'failed') raise.fail({ title: `Could not ${label}`, reason: end.reason, tryAgain: go });
      });
    };
    go();
  }, [attach, holder, api, raise]);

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
      return holder.current() === attach && takesKeys(live.typing) && paneId !== undefined &&
        live.topology.activePane?.id === paneId ? attach : null;
    };
    const paste = () => void pasteInto(destination, raise, async () => ({ kind: 'text', text: shellWord(path) }), paste);
    paste();
  }, [attach, holder, raise]);

  return { disconnect, runVerb, pastePath, making };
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
