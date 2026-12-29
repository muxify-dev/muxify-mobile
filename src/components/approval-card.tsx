import { memo, useEffect, useMemo, useState } from 'react';
import { VirtualizedListContextResetter } from '@react-native/virtualized-lists/Lists/VirtualizedListContext';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import type { AnswerPick, ApprovalAnswers, CardAnswer } from '@/chat/answer';
import { textPieces } from '@/chat/chat-rows';
import type { Approval, ApprovalKind, ApprovalOption, ApprovalQuestion } from '@/chat/conversation';
import {
  answersOf, complete, dropOther, NO_PICKS, tapLabel, typeOther, waitsForSend, type QuestionPicks,
} from '@/chat/question-picks';
import { CHAT_COLOURS } from '@/constants/app-theme';
import { hostWriteLine } from '@/domain/host-write';
import { systemClock, type Timer } from '@/lib/clock';

import { AnswerTextSheet, type TextAsk } from './answer-text-sheet';
import { ChatMarkdown } from './chat-markdown';

/** How long "Tap again" waits for the second tap of an option that `confirm`s (interaction choice 7). */
export const CONFIRM_MS = 4000;
/** The most of the screen's height that a plan's box takes; a longer plan scrolls inside it, so the chat keeps its place. */
export const PLAN_SHARE = 0.4;
/** A plan longer than this, in UTF-16 units, shows as pieces that a list mounts as they come into its box. */
const LONG_PLAN = 4096;

const KIND_WORD: Record<ApprovalKind, string> = { tool: 'Tool', question: 'Question', plan: 'Plan' };

/** What the sheet answers: an option that takes text, or the "Other…" of a question. */
type Writing = { kind: 'option'; option: ApprovalOption } | { kind: 'other'; question: ApprovalQuestion };

const bare = (label: string) => label.replace(/…$/, '');

/**
 * An open Approval of the Pane's Agent, at the bottom of the Chat View: the
 * kind, the title, the body (a tool's input, or the plan as markdown in a box
 * of at most `PLAN_SHARE` of the screen), and one button for each option the
 * Host gave, in its order, with no code per Agent. An option that `confirm`s
 * takes a second tap within `CONFIRM_MS`; one that `takes_text` opens the
 * answer sheet; one that goes `to_terminal` sends its answer and then shows
 * the Terminal View, where the dialog is. A question shows its labels, each
 * with its description, and "Other…" when it takes a typed answer. The control
 * that sent the answer (an option, a label, "Other…" or "Send answers") spins
 * from the tap's render, and the others are off until the answer ends. A card of a kind this phone does not know is read-only.
 */
export const ApprovalCard = memo(function ApprovalCard({ approval, answers, onToTerminal, onSheet, onLink }: {
  approval: Approval;
  answers: ApprovalAnswers;
  /** Shows the Pane's Terminal View. */
  onToTerminal: () => void;
  /** Hears the answer sheet open and close: while it is open, a hardware keyboard types into it, not the Composer. */
  onSheet: (open: boolean) => void;
  /** Opens a link that the user tapped in the card's text (ADR 0061). */
  onLink: (url: string) => void;
}) {
  const state = answers.of(approval.id);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [picks, setPicks] = useState<QuestionPicks>(NO_PICKS);
  /** The control whose tap sent the answer, so that control spins from the tap's render (ADR 0040). */
  const [sentBy, setSentBy] = useState<string | null>(null);
  const sheetOpen = writing !== null;
  useEffect(() => {
    if (!sheetOpen) return;
    onSheet(true);
    return () => onSheet(false);
  }, [sheetOpen, onSheet]);
  useEffect(() => {
    if (confirming === null) return;
    const timer = systemClock.after(CONFIRM_MS, () => setConfirming(null));
    return () => systemClock.cancel(timer);
  }, [confirming]);

  const off = !!answers.needsLink || state.kind !== 'open';
  // A won "… in Terminal" can leave the Approval open, as a Codex question stays open until the terminal answers it.
  // Its option then shows the Terminal View again, with no second answer.
  const handed = state.kind === 'won' && approval.options.some((option) => option.id === state.option && option.toTerminal);
  const send = (control: string, pick: AnswerPick, toTerminal = false) => {
    if (answers.answer(approval, pick, toTerminal ? onToTerminal : undefined)) setSentBy(control);
  };
  const spins = (control: string) => state.kind === 'sending' && sentBy === control;
  const pick = (option: ApprovalOption) => {
    if (handed && option.toTerminal) {
      onToTerminal();
      return;
    }
    if (off) return;
    if (option.takesText) {
      setConfirming(null);
      setWriting({ kind: 'option', option });
    } else if (option.confirm && confirming !== option.id) {
      setConfirming(option.id);
    } else {
      setConfirming(null);
      send(option.id, { kind: 'option', option: option.id, text: null }, option.toTerminal);
    }
  };
  const tap = (question: ApprovalQuestion, option: string) => {
    if (off) return;
    const next = tapLabel(approval.questions, picks, question, option);
    if ('send' in next) send(`${question.id}-${option}`, { kind: 'answers', ...next.send });
    else setPicks(next.picks);
  };
  const other = (question: ApprovalQuestion) => {
    if (off) return;
    if (picks.typed[question.id] !== undefined) setPicks(dropOther(picks, question));
    else setWriting({ kind: 'other', question });
  };
  const written = (text: string) => {
    if (answers.needsLink) return;
    const done = writing;
    setWriting(null);
    if (done === null || off) return;
    if (done.kind === 'option') {
      send(done.option.id, { kind: 'option', option: done.option.id, text: text.trim() === '' ? null : text }, done.option.toTerminal);
      return;
    }
    const next = typeOther(picks, done.question, text);
    // One question that takes one answer is answered by its typed text, as by a tap on a label.
    if (!waitsForSend(approval.questions, NO_PICKS)) send(`other-${done.question.id}`, { kind: 'answers', ...answersOf(next) });
    else setPicks(next);
  };

  const known = approval.kind !== null;
  const toTerminal = approval.options.find((option) => option.toTerminal);
  // Every option gives the Approval to the terminal: the card can only show it, so it does not say "also".
  const readOnly = approval.questions.length === 0 && approval.options.every((option) => option.toTerminal);
  return (
    <View style={[styles.card, { borderColor: CHAT_COLOURS.accent, backgroundColor: CHAT_COLOURS.card }]} testID="approval-card">
      {approval.thread ? (
        <Text style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]}>{`Sub-agent · ${approval.thread.title || approval.thread.kind}`}</Text>
      ) : null}
      <Text style={[styles.kind, { color: CHAT_COLOURS.secondaryLabel }]}>{approval.kind === null ? 'Approval' : KIND_WORD[approval.kind]}</Text>
      <Text selectable style={[styles.title, { color: CHAT_COLOURS.label }]} testID="approval-title">{approval.title}</Text>
      <ApprovalBody approval={approval} onLink={onLink} />
      <View>
        <View style={answers.needsLink ? styles.hidden : undefined} pointerEvents={answers.needsLink ? 'none' : 'auto'}
          accessibilityElementsHidden={answers.needsLink} importantForAccessibility={answers.needsLink ? 'no-hide-descendants' : 'auto'}>
          {known && approval.questions.length > 0 ? (
            <Questions approval={approval} picks={picks} off={off} spins={spins} onTap={tap} onOther={other}
              onSend={() => send('send-answers', { kind: 'answers', ...answersOf(picks) })} />
          ) : null}
          {known ? (
            <View style={styles.options}>
              {approval.options.map((option) => (
                <OptionButton key={option.id} option={option} confirming={confirming === option.id}
                  pending={spins(option.id)} off={off && !(handed && option.toTerminal)} onPress={() => pick(option)} />
              ))}
            </View>
          ) : (
            <View style={styles.options}>
              <CardButton label="Answer in Terminal" testID="approval-option-terminal" off={off && !handed} pending={spins('terminal')}
                onPress={() => (toTerminal && !handed ? send('terminal', { kind: 'option', option: toTerminal.id, text: null }, true) : onToTerminal())} />
            </View>
          )}
          {known ? <Effects options={approval.options} /> : null}
          {known ? <TerminalLine terminal={approval.terminal} readOnly={readOnly} /> : null}
          <AnswerLine state={state} handed={handed} hostName={answers.hostName} onCheck={() => answers.check(approval.id)} />
        </View>
      {answers.needsLink ? (
        <View style={styles.offline}>
          <Text style={{ color: CHAT_COLOURS.destructive }}>Needs the link</Text>
        </View>
      ) : null}
      </View>
      <AnswerTextSheet needsLink={answers.needsLink} ask={writing ? askOf(approval, writing) : null} onSend={written} onCancel={() => setWriting(null)} />
    </View>
  );
}, (was, now) => was.approval === now.approval && was.answers === now.answers && was.onToTerminal === now.onToTerminal);

/** What the sheet of an option or of an "Other…" asks for. "Change the plan…" needs words; "Deny…" sends its default reason without. */
function askOf(approval: Approval, writing: Writing): TextAsk {
  if (writing.kind === 'other') return { title: writing.question.text, placeholder: 'Your answer', send: 'Done', required: true };
  const plan = approval.kind === 'plan';
  return {
    title: approval.title,
    placeholder: plan ? 'What should change?' : 'Tell the Agent why (optional)',
    send: bare(writing.option.label),
    required: plan,
  };
}

/**
 * What the terminal does while the card is open. `live`: its own dialog shows
 * too, and the first answer wins. `blocked`: the Agent shows no dialog while
 * a Chat View holds the Approval, so the Agent stops until the card or "…
 * in Terminal" answers.
 */
function TerminalLine({ terminal, readOnly }: { terminal: Approval['terminal']; readOnly: boolean }) {
  if (terminal === 'blocked') {
    return <Text style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]} testID="approval-terminal-waits">The terminal waits for this answer</Text>;
  }
  return readOnly ? null : <Text style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]}>You can also answer in the terminal</Text>;
}

function ApprovalBody({ approval, onLink }: { approval: Approval; onLink: (url: string) => void }) {
  const { height } = useWindowDimensions();
  const box = Math.round(height * PLAN_SHARE);
  const pieces = useMemo(() => (approval.kind === 'plan' && approval.body.length > LONG_PLAN ? textPieces(approval.body) : null), [approval]);
  if (approval.body === '') return null;
  if (approval.kind !== 'plan') {
    // A tool's command or path is code; a read-only question is words.
    return (
      <ScrollView style={styles.toolBody} nestedScrollEnabled testID="approval-body">
        <Text selectable style={[approval.kind === 'tool' ? styles.mono : styles.words, { color: CHAT_COLOURS.label }]}>{approval.body}</Text>
      </ScrollView>
    );
  }
  if (pieces === null) {
    return (
      <ScrollView style={{ maxHeight: box }} nestedScrollEnabled testID="approval-plan-box">
        <ChatMarkdown text={approval.body} onLink={onLink} />
      </ScrollView>
    );
  }
  // Inside the chat list, a list of the same direction is nested: it draws a plain View, which cannot scroll on iOS.
  // The Resetter makes it a top-level list with its own scroll view. It mounts only the pieces near its box.
  return (
    <VirtualizedListContextResetter>
      <FlatList
        style={{ height: box }}
        data={pieces}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item }) => <ChatMarkdown text={item} onLink={onLink} />}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        testID="approval-plan-box"
      />
    </VirtualizedListContextResetter>
  );
}

function Questions({ approval, picks, off, spins, onTap, onOther, onSend }: {
  approval: Approval;
  picks: QuestionPicks;
  off: boolean;
  /** Whether the control that sent the answer is this one: a label as `<question>-<option>`, `other-<question>` or `send-answers`. */
  spins: (control: string) => boolean;
  onTap: (question: ApprovalQuestion, option: string) => void;
  onOther: (question: ApprovalQuestion) => void;
  onSend: () => void;
}) {
  const sends = complete(approval.questions, picks);
  return (
    <View style={styles.questions}>
      {approval.questions.map((question) => {
        const typed = picks.typed[question.id];
        return (
          <View key={question.id} style={styles.question}>
            <Text selectable style={[styles.questionText, { color: CHAT_COLOURS.label }]} testID={`approval-question-${question.id}`}>
              {question.text + (question.multi ? ' (pick any)' : '')}
            </Text>
            {question.options.map((option) => {
              const picked = picks.picked[question.id]?.includes(option.id) ?? false;
              const pending = spins(`${question.id}-${option.id}`);
              return (
                <Pressable key={option.id} onPress={() => onTap(question, option.id)} disabled={off}
                  accessibilityRole="button" accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label}
                  accessibilityState={{ selected: picked, disabled: off, busy: pending }}
                  style={[styles.pick, { borderColor: picked ? CHAT_COLOURS.accent : CHAT_COLOURS.separator, opacity: off && !pending ? 0.5 : 1 }]}
                  testID={`approval-pick-${question.id}-${option.id}`}>
                  <View style={styles.pickRow}>
                    {pending ? <ActivityIndicator size="small" color={CHAT_COLOURS.accent} testID="approval-pending" /> : null}
                    <Text style={[styles.pickLabel, { color: picked ? CHAT_COLOURS.accent : CHAT_COLOURS.label }]}>{picked ? `✓ ${option.label}` : option.label}</Text>
                  </View>
                  {option.description ? <Text style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]}>{option.description}</Text> : null}
                </Pressable>
              );
            })}
            {question.other ? (
              <Pressable onPress={() => onOther(question)} disabled={off}
                accessibilityRole="button" accessibilityLabel="Other…" accessibilityState={{ selected: typed !== undefined, disabled: off }}
                style={[styles.pick, { borderColor: typed !== undefined ? CHAT_COLOURS.accent : CHAT_COLOURS.separator, opacity: off ? 0.5 : 1 }]}
                testID={`approval-other-${question.id}`}>
                <View style={styles.pickRow}>
                  {spins(`other-${question.id}`) ? <ActivityIndicator size="small" color={CHAT_COLOURS.accent} testID="approval-pending" /> : null}
                  <Text style={[styles.pickLabel, { color: typed !== undefined ? CHAT_COLOURS.accent : CHAT_COLOURS.label }]}>
                    {typed !== undefined ? `✓ Other: ${typed.trim()}` : 'Other…'}
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {waitsForSend(approval.questions, picks) ? (
        <CardButton label="Send answers" testID="approval-send-answers" off={off || !sends} pending={spins('send-answers')} primary onPress={onSend} />
      ) : null}
    </View>
  );
}

function OptionButton({ option, confirming, pending, off, onPress }: {
  option: ApprovalOption;
  confirming: boolean;
  pending: boolean;
  off: boolean;
  onPress: () => void;
}) {
  return (
    <CardButton
      label={confirming ? `Tap again: ${bare(option.label)}` : option.label}
      testID={confirming ? `approval-confirm-${option.id}` : `approval-option-${option.id}`}
      off={off} pending={pending} primary={option.style === 'primary'} destructive={option.style === 'destructive'}
      onPress={onPress}
    />
  );
}

function CardButton({ label, testID, off, pending, primary = false, destructive = false, onPress }: {
  label: string;
  testID: string;
  off: boolean;
  pending: boolean;
  primary?: boolean;
  destructive?: boolean;
  onPress: () => void;
}) {
  // The main button is filled with the accent, as a prominent system button is; the others sit on a faint fill in their tint.
  const tint = primary ? 'white' : destructive ? CHAT_COLOURS.destructive : CHAT_COLOURS.label;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: pending }}
      style={[styles.button, { backgroundColor: primary ? CHAT_COLOURS.accent : CHAT_COLOURS.fill, opacity: off && !pending ? 0.5 : 1 }]}
      testID={testID}>
      {pending ? <ActivityIndicator size="small" color={tint} testID="approval-pending" /> : null}
      <Text style={[styles.buttonText, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

/** What each option changes past this answer, such as the rules "Always allow…" adds, under the buttons, so the user reads it before the tap. */
function Effects({ options }: { options: readonly ApprovalOption[] }) {
  const changing = options.filter((option) => option.effects.length > 0);
  if (changing.length === 0) return null;
  return (
    <>
      {changing.map((option) => {
        const heading = `${bare(option.label)}:`;
        return (
          <View key={option.id} accessible accessibilityLabel={[heading, ...option.effects.map((line) => line.replaceAll('`', ''))].join('\n')}
            testID={`approval-effects-${option.id}`}>
            <Text style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]}>{heading}</Text>
            {option.effects.map((line, i) => (
              <Text key={i} style={[styles.dim, { color: CHAT_COLOURS.secondaryLabel }]}>
                {'· '}
                {line.split('`').map((part, at) => (at % 2 === 1 ? <Text key={at} style={styles.code}>{part}</Text> : part))}
              </Text>
            ))}
          </View>
        );
      })}
    </>
  );
}

/** Where the answer stands, under the buttons: its progress, why it failed, Check when the Host did not answer, or who answered first. */
function AnswerLine({ state, handed, hostName, onCheck }: {
  state: CardAnswer;
  /** A won answer gave the Approval to the terminal, and it is still open there. */
  handed: boolean;
  hostName: string | null;
  onCheck: () => void;
}) {
  const now = useSecondTick(state.kind === 'sending');
  const words = { host: hostName, sending: 'Answering', mayHaveHappened: 'The answer may have reached the Agent.' };
  switch (state.kind) {
    case 'open':
      return state.failure === null ? null : <Text style={[styles.line, styles.failure]} testID="approval-failure">{state.failure}</Text>;
    case 'sending':
      return <Text style={[styles.line, { color: CHAT_COLOURS.secondaryLabel }]}>{hostWriteLine(state.write, words, now)}</Text>;
    case 'won':
      return handed ? <Text style={[styles.line, { color: CHAT_COLOURS.secondaryLabel }]} testID="approval-handed">The terminal has this Approval now. Answer it there.</Text> : null;
    case 'closed':
      return <Text style={[styles.line, { color: CHAT_COLOURS.secondaryLabel }]} testID="approval-closed">{state.line}</Text>;
    case 'unsure':
      return (
        <View style={styles.check}>
          <Text style={[styles.line, styles.checkText, { color: CHAT_COLOURS.secondaryLabel }]}>{hostWriteLine(state.write, words, now)}</Text>
          <CardButton label="Check" testID="approval-check" off={false} pending={false} onPress={onCheck} />
        </View>
      );
  }
}

/** The time now, renewed each second while `ticking`, so a slow answer's line counts its seconds. */
function useSecondTick(ticking: boolean): number {
  const [now, setNow] = useState(systemClock.now);
  useEffect(() => {
    if (!ticking) return;
    let timer: Timer = systemClock.after(1000, function tick() {
      setNow(systemClock.now());
      timer = systemClock.after(1000, tick);
    });
    return () => systemClock.cancel(timer);
  }, [ticking]);
  return now;
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
  offline: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  card: { marginHorizontal: 12, marginVertical: 6, padding: 12, gap: 8, borderRadius: 12, borderWidth: 1 },
  kind: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  title: { fontSize: 15, fontWeight: '600' },
  dim: { fontSize: 12 },
  toolBody: { maxHeight: 120 },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: 17 },
  words: { fontSize: 14, lineHeight: 19 },
  code: { fontFamily: 'Menlo', fontSize: 11 },
  questions: { gap: 12 },
  question: { gap: 6 },
  questionText: { fontSize: 14, fontWeight: '500' },
  pick: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, gap: 2 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pickLabel: { fontSize: 15 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, minHeight: 36 },
  buttonText: { fontSize: 15, fontWeight: '600' },
  line: { fontSize: 13 },
  failure: { color: CHAT_COLOURS.destructive },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkText: { flex: 1 },
});
