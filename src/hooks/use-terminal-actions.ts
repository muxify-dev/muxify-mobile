import { useCallback, useRef, useState } from 'react';

import { busy } from '@/composer/composer';
import { confirmRunLines } from '@/lib/confirm-run-lines';
import { describeError } from '@/lib/describe-error';
import { shellWord } from '@/lib/shell-word';
import type { Placeholder } from '@/domain/pending-action';
import { takesKeys } from '@/domain/typing';
import { systemClock } from '@/lib/clock';
import type { VerbFate, VerbProgress, VerbWatch } from '@/outbox/verb-lane';
import type { Attach, OnFate, Paste } from '@/tmux/attach';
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
    onPane: true,
    placeholder: (session: string): Making['placeholder'] => ({ kind: 'pane', session, direction: 'right' }),
    run: (on: Attach, onFate: OnFate, watch: VerbWatch) => on.split('right', onFate, watch),
  },
  'split-down': {
    onPane: true,
    placeholder: (session: string): Making['placeholder'] => ({ kind: 'pane', session, direction: 'down' }),
    run: (on: Attach, onFate: OnFate, watch: VerbWatch) => on.split('down', onFate, watch),
  },
  'new-window': {
    onPane: false,
    placeholder: (session: string): Making['placeholder'] => ({ kind: 'window', session }),
    run: (on: Attach, onFate: OnFate, watch: VerbWatch) => on.newWindow(onFate, watch),
  },
} as const;

export type MenuVerb = keyof typeof MENU_VERBS;

/** How long a Placeholder that fills the Window takes to slide in, as long as a Pane Swipe. */
export const PLACEHOLDER_SLIDE_MS = 180;
/** A slide that has not said by now that it ended never will, for example in an app that went to the background. */
export const PLACEHOLDER_SLIDE_LIMIT_MS = 1000;

/** A verb that tmux has not answered yet, as the Terminal Screen draws it: a Placeholder, oldest first. */
export interface Making {
  target: string;
  order: number;
  progress: VerbProgress | 'failed';
  reason?: string;
  retry?: () => void;
  close: () => void;
  retrying: boolean;
  placeholder: Extract<Placeholder, { kind: 'pane' | 'window' }>;
  /** What the Attach calls this tap, from when it took it. See `frontMake`. */
  tap?: number;
  /** The Pane that the Placeholder slides in over, until the slide ends. tmux can make the new Pane first, and that one must not show behind it. */
  slidesOver: string | null;
  /** The slide ended. It starts some frames after the tap, so only the animation knows when. */
  slid: () => void;
}

/* Each Split or New Window keeps its failure and its retry in its own Placeholder. */
export function useTerminalActions({ attach, holder, goHome, raise }: {
  attach: Attach | null;
  holder: AttachHolder;
  goHome: () => void;
  raise: Raise;
}) {
  // One Pending Action for each tap: each has its own Target, so a second tap
  // is not ignored behind the first, and each tap has its own Placeholder.
  const { api } = usePendingActions();
  const taps = useRef(0);
  const [making, setMaking] = useState<Making[]>([]);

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
    const { run, onPane, placeholder } = MENU_VERBS[id];
    const { sessionName, topology, sessionId, zoomed } = attach.state();
    const aim = { attach, session: sessionName, sessionId, pane: onPane ? topology.activePane?.id : undefined };
    const target = `verb:${sessionName}:${taps.current + 1}`;
    const slot = placeholder(sessionName);
    const remove = () => setMaking((list) => list.filter((row) => row.target !== target));
    const update = (patch: Partial<Making>) => setMaking((list) => list.map((row) =>
      row.target === target ? { ...row, ...patch } : row));
    const go = (retrying: boolean) => {
      if (api.busy(target)) return;
      const controller = new AbortController();
      let sent = false;
      const close = () => {
        // A press on Close may arrive just after the link came back and the line went out.
        if (sent || controller.signal.aborted) return;
        controller.abort();
        remove();
      };
      let sliding = !retrying && zoomed && slot.kind === 'pane';
      let afterSlide: (() => void) | null = null;
      const slid = () => {
        if (!sliding) return;
        sliding = false;
        update({ slidesOver: null });
        afterSlide?.();
      };
      const row: Making = {
        target, order: (taps.current += 1), placeholder: slot,
        progress: attach.state().typing.kind === 'open' ? 'sending' : 'waiting',
        retrying, close,
        slidesOver: sliding ? topology.activePane?.id ?? null : null,
        slid,
      };
      setMaking((list) => retrying ? list.map((old) => old.target === target ? row : old) : [...list, row]);
      const since = systemClock.now();
      if (sliding) systemClock.after(PLACEHOLDER_SLIDE_LIMIT_MS, slid);
      let retryable = true;
      let wentBack = false;
      void api.startAndReport(target, async (here) => {
        try {
          aimAt(holder, aim);
        } catch (error) {
          retryable = false;
          return here.refuse(describeError(error));
        }
        const { typing } = attach.state();
        // The next automatic try can be later than the new tap's deadline.
        if (retrying && typing.kind === 'waiting' && typing.for === 'reconnecting') attach.reconnect();
        const fate = await new Promise<VerbFate>((resolve, reject) => {
          run(attach, (end, behind) => {
            wentBack = behind === true;
            resolve(end);
          }, {
            signal: controller.signal,
            tapped: (tap) => update({ tap }),
            show: (progress) => {
              if (progress === 'sending') sent = true;
              update({ progress });
            },
          }).catch(reject);
        });
        if (fate.kind === 'refused') {
          retryable = false;
          here.refuse(/^no space for (?:a )?new pane$/.test(fate.error) ? 'No space for a new Pane' : fate.error);
        }
        if (fate.kind === 'dropped' && fate.reason !== 'cancelled' && fate.reason !== 'the Session was left') {
          retryable = fate.reason === 'tmux did not run it within 30 s';
          here.refuse(retryable ? (slot.kind === 'pane' ? 'Not split: no link for 30 s' : 'Not opened: no link for 30 s') : fate.reason);
        }
      }, { placeholder: slot }).then((end) => {
        if (!end || controller.signal.aborted) return;
        const finish = () => {
          if (end.kind !== 'failed') return remove();
          const retry = () => {
            if (controller.signal.aborted) return;
            controller.abort();
            go(true);
          };
          // The user went back to another Pane, so the reason comes to them there.
          if (wentBack) {
            remove();
            raise.fail({
              title: slot.kind === 'pane' ? 'Could not split the Pane' : 'Could not open the Window',
              reason: end.reason, tryAgain: retryable ? () => go(false) : undefined,
            });
            return;
          }
          sent = false;
          update({ progress: 'failed', reason: end.reason, retry: retryable ? retry : undefined });
        };
        const left = retrying ? 1000 - (systemClock.now() - since) : 0;
        if (sliding) afterSlide = finish;
        else if (left > 0) systemClock.after(left, finish);
        else finish();
      });
    };
    go(false);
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
function aimAt(holder: AttachHolder, { attach, session, sessionId, pane }: {
  attach: Attach; session: string; sessionId: string | null; pane: string | undefined;
}): void {
  const now = attach.state();
  const same = sessionId !== null && now.sessionId !== null ? now.sessionId === sessionId : now.sessionName === session;
  if (holder.current() !== attach || !same || now.sessionName !== session) throw new TargetGone(`The Terminal is no longer on ${session}.`);
  if (pane === undefined || now.topology.activePane?.id === pane) return;
  if (!now.topology.panes.some((each) => each.id === pane)) throw new TargetGone('The Pane is gone.');
  if (now.typing.kind !== 'open' || attach.selectPane(pane) !== 'now') {
    throw new TargetGone('The Pane is no longer active.');
  }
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
