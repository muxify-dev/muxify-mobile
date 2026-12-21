/**
 * The Edit sheet's model. Save sends one write for each field that differs
 * from what the Host last had, and nothing for the rest, so a phone edit of the
 * title does not put back a Note that the Mac changed in the meantime.
 */

import type { UnknownOutcome } from './request';

/** A Topic's two fields that the Edit sheet can change. */
export interface TopicFields {
  title: string;
  /** null is no Note. */
  note: string | null;
}

export type TopicField = keyof TopicFields;

/** One write to the Host: `topic rename` or `topic note`. */
export type TopicChange =
  | { field: 'title'; title: string }
  | { field: 'note'; note: string | null };

/** What one write came to. `unknown` is a Request in doubt: the Host may have made the change. */
export type TopicWrite = { kind: 'changed' } | { kind: 'failed'; error: string; failureKind?: string } | UnknownOutcome;

/** The Host's reason, under the field whose write it refused. */
export type FieldErrors = Partial<Record<TopicField, string>>;

/** The fields as the user typed them, as the Host keeps them: trimmed, and an empty Note is no Note. */
export function typedFields(title: string, note: string): TopicFields {
  const trimmedNote = note.trim();
  return {
    title: title.trim(),
    note: trimmedNote === '' ? null : trimmedNote,
  };
}

/** The writes that make `saved` into `wanted`, in field order. */
export function changes(saved: TopicFields, wanted: TopicFields): TopicChange[] {
  const writes: TopicChange[] = [];
  if (wanted.title !== saved.title) writes.push({ field: 'title', title: wanted.title });
  if (wanted.note !== saved.note) writes.push({ field: 'note', note: wanted.note });
  return writes;
}

/** The fields once the Host has done `change`. */
export function applied(fields: TopicFields, change: TopicChange): TopicFields {
  switch (change.field) {
    case 'title':
      return { ...fields, title: change.title };
    case 'note':
      return { ...fields, note: change.note };
  }
}

/** The Topic's fields as a route param, from the Attach to the Edit sheet. */
export function fieldsParam(fields: TopicFields): string {
  return JSON.stringify(fields);
}

/** A route param is open to any deep link, so a bad one gives null and the sheet does not open a form. */
export function fieldsFromParam(param: string | undefined): TopicFields | null {
  if (param === undefined) return null;
  try {
    const value: unknown = JSON.parse(param);
    const { title, note } = value as Record<string, unknown>;
    if (typeof title !== 'string') return null;
    if (note !== null && typeof note !== 'string') return null;
    return { title, note };
  } catch {
    return null;
  }
}
