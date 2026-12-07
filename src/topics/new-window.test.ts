import type { SessionId, TopicId } from './environment';
import { newWindowSections } from './new-window';
import type { SessionPathChoice } from './session-paths';
import type { TopicDetail } from './topic-detail';

const choice = (over: Partial<SessionPathChoice>): SessionPathChoice => ({
  kind: 'session_path', name: 'gs', label: 'GS', directory: '/work/gs', worktree: null, alsoIn: [], inThisTopic: false, ...over,
});
const window = (id: string) => ({ id, index: 0, name: id, mark: null, browserTabs: { kind: 'unknown' as const } });
const topic: TopicDetail = {
  id: 't1' as TopicId, label: 'Fix', note: null, tags: [], state: 'live',
  agentPanes: [],
  sessions: [
    { id: 's1' as SessionId, name: 'gs/fix', windows: [window('@1'), window('@2')] },
    { id: 's2' as SessionId, name: 'gs+2/fix', windows: [window('@3')] },
  ],
};

describe('the rows of New Window in…', () => {
  const rows = [
    choice({ name: 'notes', label: 'Notes', directory: '/work/notes' }),
    choice({ kind: 'worktree', name: 'gs-fix', label: 'GS fix', directory: '/work/gs-fix', worktree: { path: '/work/gs-fix', branch: 'fix' } }),
    choice({ inThisTopic: true }),
    choice({ inThisTopic: true, directory: '/work/gs', worktree: { path: '/work/gs', branch: null } }),
  ];

  it('comes in the groups In this Topic, Worktrees, Session Paths, then the home folder', () => {
    expect(newWindowSections(rows, '', topic).map((section) => [section.title, section.choices.map((each) => each.directory)])).toEqual([
      ['In this Topic', ['/work/gs']],
      ['Worktrees', ['/work/gs-fix']],
      ['Session Paths', ['/work/notes']],
      ['Home Folder', ['~']],
    ]);
  });

  it('lists a folder of the Topic once, with the Windows of the Topic’s Sessions there', () => {
    const [inTopic] = newWindowSections(rows, '', topic);

    expect(inTopic.choices.map((each) => each.windows)).toEqual([3]);
  });

  it('leaves out a group with no row, and keeps only the rows a search matches', () => {
    expect(newWindowSections(rows, 'notes', topic).map((section) => section.title)).toEqual(['Session Paths']);
    expect(newWindowSections([], '', null).map((section) => section.title)).toEqual(['Home Folder']);
  });
});
