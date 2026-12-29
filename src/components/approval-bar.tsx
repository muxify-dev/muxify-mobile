import type { ApprovalAnswers } from '@/chat/answer';
import type { PaneView } from '@/chat/chat-view-choice';
import type { Approval, ApprovalOption } from '@/chat/conversation';
import type { ConversationState } from '@/chat/conversation-store';
import type { Appearance } from '@/constants/app-theme';

import { Banner, type BannerAction } from './banner';

/** An open Approval that a Chat View holds, and the option that gives it back to the terminal. */
export interface HeldApproval {
  approval: Approval;
  toTerminal: ApprovalOption;
}

/**
 * The Approval that the bar offers on the active Pane, or null. It shows only
 * in the Terminal View: the Chat View has the card. The Host says
 * `terminal: blocked` while a watcher holds the hook, so the Agent's terminal
 * shows no dialog. Only an Approval that offers an option `to_terminal` can be
 * given back from here.
 */
export function heldApproval(view: PaneView | null, conversation: ConversationState | null): HeldApproval | null {
  if (view !== 'terminal' || conversation === null) return null;
  for (const approval of conversation.approvals) {
    if (approval.terminal !== 'blocked') continue;
    const toTerminal = approval.options.find((option) => option.toTerminal);
    if (toTerminal) return { approval, toTerminal };
  }
  return null;
}

const TITLE = 'Approval open in the Chat View';

/**
 * One solid line over the Terminal View of a Pane whose Approval a Chat View holds,
 * on this phone or on another client: the Agent's dialog does not show in the
 * terminal while it is held. "Answer here" sends the option `to_terminal`, and
 * the Agent shows its dialog. The bar spins from the tap until
 * `approval_closed` removes it; a failed answer says why, and an unsure one
 * offers Check (ADR 0020).
 */
export function ApprovalBar({ held, answers, appearance, palette }: {
  held: HeldApproval;
  answers: ApprovalAnswers;
  appearance: 'light' | 'dark';
  palette: Appearance;
}) {
  const { approval, toTerminal } = held;
  const state = answers.of(approval.id);
  const pending = state.kind === 'sending' || state.kind === 'won';
  const answerHere: BannerAction = {
    id: 'answer-here',
    label: 'Answer here',
    disabled: state.kind !== 'open',
    onPress: () => void answers.answer(approval, { kind: 'option', option: toTerminal.id, text: null }),
    testID: 'approval-bar-answer-here',
  };
  const check: BannerAction = { id: 'check', label: 'Check', onPress: () => answers.check(approval.id), testID: 'approval-bar-check' };
  const failure = state.kind === 'open' ? state.failure : state.kind === 'closed' ? state.line : null;
  return (
    <Banner
      title={TITLE}
      body={failure ?? undefined}
      leading={pending ? { busy: true } : { symbol: 'hand.raised.fill' }}
      tone={state.kind === 'open' && state.failure !== null ? 'warning' : 'neutral'}
      actions={[answers.needsLink ? { ...answerHere, label: 'Needs the link', disabled: true } : state.kind === 'unsure' ? check : answerHere]}
      appearance={appearance}
      shape="bar"
      palette={palette}
      accessibilityLabel={`${TITLE} · ${answers.needsLink ? 'Needs the link' : 'Answer here'}`}
      testID="approval-bar"
    />
  );
}
