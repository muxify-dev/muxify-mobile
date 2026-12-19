import type { SectionRow } from '@/components/home-section-rows';
import { moveTargets, findCardRow } from '@/domain/host-screen-move';
import type { CardRow } from '@/domain/host-screen';
import type { TopicId } from '@/topics/environment';
import type { SortKey } from '@/topics/sort-key';

import { drawnSections } from './home-drawn-sections';

const key = (text: string) => text as SortKey;
const topic = (id: string, sortKey: string) => ({ kind: 'topic', id: id as TopicId, label: id, sortKey: key(sortKey) }) as unknown as CardRow;
/** A drawn row with the key of its place; `now` is the key that the newest content says. */
const drawn = (hostId: string, id: string, placeKey: string, now = placeKey): SectionRow =>
  ({ kind: 'row', id: `${hostId}:${id}`, height: 's', hostId, row: topic(id, now), place: 'middle', gapBelow: 0, section: 'unbenched', sortKey: key(placeKey) }) as unknown as SectionRow;

describe('drawnSections', () => {
  const places = new Map([['a', { keyed: true }], ['b', { keyed: true }]]);

  it('names a drop between two drawn rows by their keys, whatever the newest content of a waiting Host says', () => {
    // Host b's reorder waits: b2 is drawn between a1 and b1, but its newest key says it is last.
    const rows = [drawn('a', 'a1', '2'), drawn('b', 'b2', '4', '9'), drawn('b', 'b1', '6'), drawn('a', 'a2', '8')];
    const { sections, idOf } = drawnSections(rows);
    const picked = findCardRow(sections, 'a', { kind: 'topic', id: 'a2' as TopicId })!;
    const { rows: targets } = moveTargets(sections, { hostId: 'a', card: { kind: 'topic', id: 'a2' as TopicId } }, places);
    const above = [...targets].find(([listed]) => idOf.get(listed) === 'b:b2')![1];
    expect(above.kind === 'put' && above.key > '2' && above.key < '4').toBe(true);
    expect(idOf.get(picked)).toBe('a:a2');
  });

  it('groups the rows by their section, in the drawn order', () => {
    const { sections } = drawnSections([drawn('a', 'a1', '2'), { ...drawn('a', 'a2', '4'), section: 'bench' } as SectionRow]);
    expect(sections.map((section) => [section.id, section.rows.length])).toEqual([['unbenched', 1], ['bench', 1]]);
  });
});
