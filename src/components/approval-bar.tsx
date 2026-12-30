import { ActivityIndicator, PlatformColor, Pressable, Text } from 'react-native';
import type { ApprovalAnswers } from '@/chat/answer';
import type { PaneView } from '@/chat/chat-view-choice';
import type { Approval, ApprovalOption } from '@/chat/conversation';
import type { ConversationState } from '@/chat/conversation-store';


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

/** A tap returns the question to the Agent in the Terminal View. */
export function ApprovalBar({ held, answers }: { held: HeldApproval; answers: ApprovalAnswers }) {
  const { approval, toTerminal } = held;
  const state = answers.of(approval.id);
  const pending = state.kind === 'sending' || state.kind === 'won';
  const check = state.kind === 'unsure';
  const failure = state.kind === 'open' ? state.failure : state.kind === 'closed' ? state.line : null;
  const label = answers.needsLink ? 'Needs the link' : pending ? 'Answering…' : check ? 'Check'
    : failure ? 'Try again' : 'Answer here';
  const disabled = answers.needsLink || (state.kind !== 'open' && !check);
  const color = PlatformColor(answers.needsLink || failure || check ? 'systemRed' : 'systemOrange');
  const press = () => {
    if (disabled) return;
    if (check) answers.check(approval.id);
    else void answers.answer(approval, { kind: 'option', option: toTerminal.id, text: null });
  };
  return (
    <Pressable testID={check ? 'approval-bar-check' : 'approval-bar-answer-here'}
      accessibilityLabel={'Approval · ' + label} accessibilityHint={failure ?? undefined}
      accessibilityRole="button" disabled={disabled} onPress={press}
      style={{ flexDirection: 'row', alignItems: 'center', maxWidth: '100%', height: 18 }}>
      {pending ? <ActivityIndicator size="small" color={color} /> : null}
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}
        style={{ fontSize: 12, fontWeight: '600', color }}>{'Approval · ' + label}</Text>
    </Pressable>
  );
}
