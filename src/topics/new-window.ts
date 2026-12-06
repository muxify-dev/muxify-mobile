import { sessionBaseName, sessionStem } from './add-session';
import { searchFields, type SessionPathChoice } from './session-paths';
import type { TopicDetail } from './topic-detail';

/** A row of New Window in…: a folder choice of Add a Session, and how many Windows the Topic has there. */
export interface NewWindowChoice extends SessionPathChoice {
  /** Null when the Topic has no Session for the folder, or the Host has not described its Windows. */
  windows: number | null;
}

export interface NewWindowSection {
  id: 'in-topic' | 'worktrees' | 'paths' | 'home';
  title: string;
  choices: NewWindowChoice[];
}

/** The home folder as a choice. The Host's home is `~`: `onHost` makes it absolute before a send. */
const HOME: SessionPathChoice = {
  kind: 'session_path', name: 'home', label: '~', directory: '~', worktree: null, alsoIn: [], inThisTopic: false,
};

/**
 * The rows of New Window in…: the groups of Add a Session in this order, "In
 * this Topic" with each folder once and its Windows, "Worktrees", "Session
 * Paths", then the home folder. A group with no row is left out.
 *
 * The Topic's Windows in a folder are those of its Sessions whose base name,
 * without `+2`, is the row's Session name.
 */
export function newWindowSections(choices: readonly SessionPathChoice[], query: string, topic: TopicDetail | null): NewWindowSection[] {
  const windowsOf = (name: string): number | null => {
    const known = (topic?.sessions ?? []).filter((session) => session.windows !== null && sessionStem(sessionBaseName(session.name)) === name);
    return known.length === 0 ? null : known.reduce((sum, session) => sum + (session.windows?.length ?? 0), 0);
  };
  const sections: NewWindowSection[] = [
    { id: 'in-topic', title: 'In this Topic', choices: [] },
    { id: 'worktrees', title: 'Worktrees', choices: [] },
    { id: 'paths', title: 'Session Paths', choices: [] },
    { id: 'home', title: 'Home Folder', choices: [] },
  ];
  const search = query.trim().toLocaleLowerCase();
  const listed = new Set<string>();
  for (const choice of [...choices, HOME]) {
    if (!searchFields(choice).some((field) => field.toLocaleLowerCase().includes(search))) continue;
    const index = choice === HOME ? 3 : choice.inThisTopic ? 0 : choice.kind === 'worktree' ? 1 : 2;
    // One folder is one Session here: a folder the Topic has twice is one row.
    if (index === 0 && listed.has(choice.directory)) continue;
    listed.add(choice.directory);
    sections[index].choices.push({ ...choice, windows: index === 0 ? windowsOf(choice.name) : null });
  }
  return sections.filter((section) => section.choices.length > 0);
}

/** "3 Windows" for a folder of the Topic that has Windows, else nothing. */
export function windowCount(choice: NewWindowChoice): string | null {
  return choice.windows === null ? null : `${choice.windows} ${choice.windows === 1 ? 'Window' : 'Windows'}`;
}
