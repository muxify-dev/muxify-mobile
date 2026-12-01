import type { ApprovalQuestion } from './conversation';

/**
 * The answers on a question card so far, by question id: the labels picked,
 * and the typed text of each question whose "Other…" is on. One question that
 * takes one answer answers at the tap of a label. Several questions, one that
 * takes more answers, or an "Other…" that is on wait for "Send answers" until
 * each question has its answer. The same rules as the Mac's card.
 */
export interface QuestionPicks {
  picked: Readonly<Record<string, readonly string[]>>;
  /** The text of each question whose "Other…" is on, empty until the user types. */
  typed: Readonly<Record<string, string>>;
}

/** What goes in `answer`: the picks, and each typed text, by question id. */
export interface QuestionAnswers {
  picks: Readonly<Record<string, readonly string[]>>;
  other: Readonly<Record<string, string>>;
}

export const NO_PICKS: QuestionPicks = { picked: {}, typed: {} };

const answersAtOnce = (questions: readonly ApprovalQuestion[]) => questions.length === 1 && !questions[0]!.multi;

/** The text without the spaces around it, or null when nothing is left. */
function worded(text: string | undefined): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/** Whether the card shows "Send answers": a tap on a label does not answer by itself. */
export function waitsForSend(questions: readonly ApprovalQuestion[], picks: QuestionPicks): boolean {
  return !answersAtOnce(questions) || Object.keys(picks.typed).length > 0;
}

/** Whether each question has an answer, so "Send answers" is on. */
export function complete(questions: readonly ApprovalQuestion[], picks: QuestionPicks): boolean {
  return questions.every((question) => (picks.picked[question.id] ?? []).length > 0 || worded(picks.typed[question.id]) !== null);
}

/** The answers to send: the picks, and each typed text that has words, without the spaces around it. */
export function answersOf(picks: QuestionPicks): QuestionAnswers {
  const other: Record<string, string> = {};
  for (const [question, text] of Object.entries(picks.typed)) {
    const words = worded(text);
    if (words !== null) other[question] = words;
  }
  return { picks: Object.fromEntries(Object.entries(picks.picked).filter(([, labels]) => labels.length > 0)), other };
}

/**
 * A tap on a label. It gives the answers to send when that tap answers the
 * card, or the picks after it: it picks the label, or unpicks it. A question
 * that takes one answer swaps its pick, and turns its "Other…" off.
 */
export function tapLabel(
  questions: readonly ApprovalQuestion[], picks: QuestionPicks, question: ApprovalQuestion, option: string,
): { send: QuestionAnswers } | { picks: QuestionPicks } {
  if (answersAtOnce(questions)) return { send: { picks: { [question.id]: [option] }, other: {} } };
  const typed = { ...picks.typed };
  if (!question.multi) delete typed[question.id];
  const held = picks.picked[question.id] ?? [];
  const labels = held.includes(option)
    ? held.filter((each) => each !== option)
    : question.multi ? [...held, option] : [option];
  return { picks: { picked: { ...picks.picked, [question.id]: labels }, typed } };
}

/** The picks with the text of the question's "Other…", which turns it on. A question that takes one answer drops its pick. */
export function typeOther(picks: QuestionPicks, question: ApprovalQuestion, text: string): QuestionPicks {
  if (!question.other) return picks;
  const picked = question.multi ? picks.picked : { ...picks.picked, [question.id]: [] };
  return { picked, typed: { ...picks.typed, [question.id]: text } };
}

/** The picks with the question's "Other…" off and its text gone. */
export function dropOther(picks: QuestionPicks, question: ApprovalQuestion): QuestionPicks {
  const typed = { ...picks.typed };
  delete typed[question.id];
  return { ...picks, typed };
}
