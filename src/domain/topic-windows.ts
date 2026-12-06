import type { Topology } from '@/tmux/topology';
import type { TopicDetail } from '@/topics/topic-detail';
import { sessionBaseName, sessionStem } from '@/topics/add-session';

import { topicTitleRows, type TitleRow, type TitleWindowRow } from './title-rows';

/**
 * The Folder label of each live Session of a Topic, by Session name: the
 * Session's base name, and `gs 2` for a second Session whose base name is
 * `gs` or `gs+2`. It is the Mac's rule (BoardModel `topicWindows`): a
 * Session's number is how many Sessions with its stem came before it.
 */
export function folderLabels(sessionNames: readonly string[]): Map<string, string> {
  const seen = new Map<string, number>();
  return new Map(sessionNames.map((name) => {
    const stem = sessionStem(sessionBaseName(name));
    const number = (seen.get(stem) ?? 0) + 1;
    seen.set(stem, number);
    return [name, number === 1 ? stem : `${stem} ${number}`];
  }));
}

/**
 * The Topic Windows of an open Topic as one flat list: the live Sessions in
 * the order the Host gives them, and in each Session its Windows by tmux
 * index. A row names its Session, so a pick in another Session switches the
 * client there. A row carries its Folder label only when the Topic has 2 or
 * more live Sessions: with one, the label would name the only folder.
 */
export function topicWindowRows(topic: TopicDetail, attached: { session: string; topology: Topology }): TitleWindowRow[] {
  const sessions = topicTitleRows(topic, attached).filter((row): row is Extract<TitleRow, { kind: 'session' }> => row.kind === 'session');
  const labels = sessions.length >= 2 ? folderLabels(sessions.map((session) => session.name)) : null;
  return sessions.flatMap((session) =>
    [...session.windows].sort((a, b) => a.index - b.index).map((window): TitleWindowRow => ({
      ...window,
      session: session.name,
      ...(labels === null ? {} : { folder: labels.get(session.name) }),
    })));
}

/** What the Title Sheet and the Edge Drawer list for an open Topic: one flat list on a Host with `topic-windows`, else a section for each Session. */
export function openTopicRows(topic: TopicDetail, attached: { session: string; topology: Topology }, topicWindows: boolean): TitleRow[] {
  return topicWindows ? topicWindowRows(topic, attached) : topicTitleRows(topic, attached);
}

/**
 * What the dim line of the Header names for the attached Session of a Topic.
 * On a Host with `topic-windows` it is the Folder label, once the Topic has 2
 * or more live Sessions; else the Session's own name.
 */
export function headerSessionName(topic: TopicDetail, attachedSession: string, topicWindows: boolean): string {
  if (!topicWindows) return attachedSession;
  const names = topic.sessions.map((session) => session.name);
  if (!names.includes(attachedSession)) names.push(attachedSession);
  return names.length < 2 ? attachedSession : folderLabels(names).get(attachedSession) ?? attachedSession;
}
