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

/**
 * Sends each change, one at a time, and gives back what the Host now has. A
 * write that fails leaves its field as the Host had it, so the next Save with
 * the returned `saved` sends that field again and not the ones that went
 * through. A write that the Host has in doubt stops the Save, and `inDoubt`
 * carries the Host's words: the caller cannot know what that field is now.
 */
export async function saveTopicEdit(
  saved: TopicFields,
  wanted: TopicFields,
  write: (change: TopicChange) => Promise<TopicWrite>,
): Promise<{ saved: TopicFields; errors: FieldErrors; inDoubt?: string }> {
  let now = saved;
  const errors: FieldErrors = {};
  for (const change of changes(saved, wanted)) {
    const result = await write(change);
    if (result.kind === 'unknown') return { saved: now, errors, inDoubt: result.message };
    if (result.kind === 'failed') errors[change.field] = result.error;
    else now = applied(now, change);
  }
  return { saved: now, errors };
}

function applied(fields: TopicFields, change: TopicChange): TopicFields {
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
