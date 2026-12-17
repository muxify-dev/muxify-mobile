import type { SessionId, TopicId } from '@/topics/environment';
import type { TopicDetail } from '@/topics/topic-detail';
import type { Topology } from '@/tmux/topology';
import type { Window } from '@/tmux/tmux-client';

import { destinationRows } from './destinations';
import { headerSessionName, openTopicRows } from './topic-windows';

const tmuxWindow = (over: Partial<Window>): Window => ({
  id: '@0', index: 0, name: 'shell', active: false, paneCount: 1, zoomed: false, command: 'bash', ...over,
});
const listed = (id: string, index: number, name: string) => ({ id, index, name, mark: null, browserTabs: { kind: 'unknown' as const } });
const session = (name: string, windows: ReturnType<typeof listed>[] | null) => ({ id: name as SessionId, name, windows });
const topicOf = (...sessions: ReturnType<typeof session>[]): TopicDetail => ({
  id: 't1' as TopicId, label: 'Fix reward drop', note: null, state: 'live', sessions, agentPanes: [],
});
const topology = (...windows: Window[]): Topology => ({ windows, panes: [] });

/** [Session, Folder label, Window name] of each row, in list order. */
const shown = (rows: ReturnType<typeof openTopicRows>) =>
  rows.map((row) => (row.kind === 'window' ? [row.session, row.folder, row.name] : ['header', row.name]));

describe('the Topic Windows of an open Topic', () => {
  // tmux lists the attached Session's Windows by index, so the Topology comes in any order the test likes.
  const attached = { session: 'gs/fix', topology: topology(
    tmuxWindow({ id: '@1', index: 1, name: 'editor', active: true }),
    tmuxWindow({ id: '@0', index: 0, name: 'shell' }),
  ) };

  it('is one list of Windows with no Folder label while the Topic has one live Session', () => {
    const rows = openTopicRows(topicOf(session('gs/fix', [listed('@1', 1, 'editor')])), attached, true);

    expect(shown(rows)).toEqual([['gs/fix', undefined, 'shell'], ['gs/fix', undefined, 'editor']]);
  });

  it('lists the Sessions in the Host’s order and each Session’s Windows by tmux index, with the Session’s base name as the Folder label', () => {
    const topic = topicOf(
      session('gs/fix', [listed('@1', 1, 'editor'), listed('@0', 0, 'shell')]),
      session('client/fix', [listed('@7', 0, 'claude')]),
    );

    expect(shown(openTopicRows(topic, attached, true))).toEqual([
      ['gs/fix', 'gs', 'shell'],
      ['gs/fix', 'gs', 'editor'],
      ['client/fix', 'client', 'claude'],
    ]);
  });

  it('shows a second Session of one folder as `gs 2`', () => {
    const topic = topicOf(
      session('gs/fix', [listed('@1', 1, 'editor')]),
      session('gs+2/fix', [listed('@8', 0, 'logs')]),
    );

    expect(shown(openTopicRows(topic, attached, true)).map((row) => row[1])).toEqual(['gs', 'gs', 'gs 2']);
    expect(headerSessionName(topic, 'gs+2/fix', true)).toBe('gs 2');
  });

  it('keeps today’s Session sections, with no Folder label, on a Host without `topic-windows`', () => {
    const topic = topicOf(session('gs/fix', [listed('@1', 1, 'editor')]), session('client/fix', [listed('@7', 0, 'claude')]));

    expect(shown(openTopicRows(topic, attached, false))).toEqual([['header', 'gs/fix'], ['header', 'client/fix']]);
    expect(headerSessionName(topic, 'client/fix', false)).toBe('client/fix');
  });

  it('names the Session in the header while the Topic has one live Session', () => {
    expect(headerSessionName(topicOf(session('gs/fix', [])), 'gs/fix', true)).toBe('gs/fix');
  });

  it('gives the Edge Drawer no Session rows, and each Window row the Session a pick switches to', () => {
    const topic = topicOf(session('gs/fix', [listed('@1', 1, 'editor')]), session('client/fix', [listed('@7', 0, 'claude')]));
    const rows = destinationRows({
      topic: topic.label, rows: openTopicRows(topic, attached, true), attachedSession: 'gs/fix',
      panes: [], pages: new Map(), mac: null, onScreen: { kind: 'pane' },
    });

    expect(rows.map((row) => [row.kind, row.kind === 'window' ? row.session : null])).toEqual([
      ['topic', null], ['window', 'gs/fix'], ['window', 'gs/fix'], ['window', 'client/fix'], ['all-tabs', null],
    ]);
  });
});
