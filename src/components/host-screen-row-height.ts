import type { HostScreenRow } from '@/domain/host-screen';

/**
 * Which fields of each row change its height, for the Touch hold (ADR 0081): a
 * row that grows or shrinks moves every row below it, so it waits with the
 * order. This lives beside `HostScreenRowView`: when the view draws a line
 * from a new field, the field goes in this table as `height`, and
 * `host-screen-row-height.test.tsx` fails when the view draws a line that the
 * table calls `content`.
 *
 * - `height`: the field can add, remove or wrap a line. A text that the row draws as a line (a Topic's label, a note) is
 *   `height` whatever its length: a long one wraps, so a rename can change the height.
 * - `content`: the field changes what a line says, not how many lines there are.
 * - `identity`: the field says which row it is, and so is never a change of one row.
 *
 * Each table lists every field of its row, so a field added to a row does not
 * compile until it is placed here.
 */
type FieldKinds<Row> = { [Field in keyof Row]-?: 'height' | 'content' | 'identity' };
type RowOf<Kind extends HostScreenRow['kind']> = Extract<HostScreenRow, { kind: Kind }>;

export const ROW_FIELDS: { [Kind in HostScreenRow['kind']]: FieldKinds<RowOf<Kind>> } = {
  session: { kind: 'identity', name: 'identity', windowCount: 'height', topicLabel: 'height', hostName: 'height', onHost: 'content', activity: 'content' },
  note: { kind: 'identity', text: 'height' },
  topic: {
    kind: 'identity', id: 'identity', label: 'height', note: 'height', mark: 'content', pinned: 'content',
    section: 'content', dimmed: 'height', seed: 'content', sortKey: 'identity',
  },
  'board-session': { kind: 'identity', card: 'height', name: 'height', mark: 'content', pinned: 'content', section: 'content', sortKey: 'identity' },
  bench: { kind: 'identity', opened: 'content' },
  'unknown-card': { kind: 'identity', text: 'height', sortKey: 'identity' },
  'no-topic': { kind: 'identity', count: 'content', opened: 'content' },
};

/**
 * A key for the height of a row: two rows of one id with the same key take the
 * same room. It reads the `height` fields of the table above. A mark never
 * changes it: the row view keeps the mark's room whether or not a mark shows,
 * so a mark cannot change the width that a label wraps in.
 */
export function rowHeight(row: HostScreenRow): string {
  switch (row.kind) {
    case 'session':
      return `session:${row.hostName ?? ''}:${row.topicLabel ?? ''}:${row.windowCount !== undefined}`;
    case 'note':
    case 'unknown-card':
      return `${row.kind}:${row.text}`;
    case 'topic':
      return `topic:${row.label}:${row.note ?? ''}:${row.dimmed}`;
    case 'board-session':
      return `board-session:${row.name}:${row.card.kind === 'dormant-session'}`;
    default:
      return row.kind;
  }
}
