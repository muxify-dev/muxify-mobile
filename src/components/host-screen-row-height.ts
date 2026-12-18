import type { HostScreenRow } from '@/domain/host-screen';

/**
 * Which fields of each row change its height, for the Touch hold (ADR 0081): a
 * row that grows or shrinks moves every row below it, so it waits with the
 * order. This lives beside `HostScreenRowView`: when the view draws a line
 * from a new field, the field goes in this table as `height`, and
 * `host-screen-row-height.test.tsx` fails when the view draws a line that the
 * table calls `content`.
 *
 * - `height`: the field can add, remove or wrap a line.
 * - `content`: the field changes what a line says, not how many lines there are.
 * - `identity`: the field says which row it is, and so is never a change of one row.
 *
 * Each table lists every field of its row, so a field added to a row does not
 * compile until it is placed here.
 */
type FieldKinds<Row> = { [Field in keyof Row]-?: 'height' | 'content' | 'identity' };
type RowOf<Kind extends HostScreenRow['kind']> = Extract<HostScreenRow, { kind: Kind }>;

export const ROW_FIELDS: { [Kind in HostScreenRow['kind']]: FieldKinds<RowOf<Kind>> } = {
  session: { kind: 'identity', name: 'identity', windowCount: 'height', topicLabel: 'height', onHost: 'content' },
  note: { kind: 'identity', text: 'height' },
  topic: {
    kind: 'identity', id: 'identity', label: 'content', note: 'height', mark: 'content', pinned: 'content',
    section: 'content', dimmed: 'height', seed: 'content',
  },
  'board-session': { kind: 'identity', card: 'height', name: 'content', mark: 'content', pinned: 'content', section: 'content' },
  bench: { kind: 'identity', opened: 'content' },
  'unknown-card': { kind: 'identity', text: 'height' },
  'no-topic': { kind: 'identity', count: 'content', opened: 'content' },
};

/**
 * A key for the height of a row: two rows of one id with the same key take the
 * same room. It reads the `height` fields of the table above.
 */
export function rowHeight(row: HostScreenRow): string {
  switch (row.kind) {
    case 'session':
      return `session:${row.topicLabel !== null || row.windowCount !== undefined}`;
    case 'note':
    case 'unknown-card':
      return `${row.kind}:${row.text}`;
    case 'topic':
      return `topic:${row.note !== null}:${row.dimmed}`;
    case 'board-session':
      return `board-session:${row.card.kind === 'dormant-session'}`;
    default:
      return row.kind;
  }
}
