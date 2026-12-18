import { parseMark, parseTopicState, sessionId, topicId, type BoardSessionId, type Mark, type SessionId, type TopicId, type TopicState } from './environment';
import { array, number, object, string } from './json-shape';

export type GoToTarget =
  | { topic: { id: TopicId; state: TopicState } }
  | { settled: { id: TopicId } }
  | { board_session: { id: BoardSessionId } }
  | { session: { id: SessionId; name: string } }
  | { session_path: { directory: string; name: string } };

export interface GoToText { text: string; marks: number[] }
export interface HostGoToRow {
  id: string;
  kind: string;
  title: GoToText;
  detail: GoToText;
  trailing: string;
  mark: Mark | null;
  target: GoToTarget;
  /** The row's folder on the Host, as an absolute path: Copy Path and Paste Path use it. Null for a Topic, a Settled Topic and a Dormant Board Session, and on a Host older than the key. */
  path: string | null;
}
export interface GoToSection { id: string; title: string | null; rows: HostGoToRow[] }

/** Null for a target kind this phone does not draw, such as the Tag rows that a Host from before the removal of Tags still sends. */
function target(value: unknown): GoToTarget | null {
  const t = object(value, 'target');
  if ('topic' in t) {
    const topic = object(t.topic, 'topic');
    return { topic: { id: topicId(topic.id, 'topic.id'), state: parseTopicState(topic.state) } };
  }
  if ('settled' in t) return { settled: { id: topicId(object(t.settled, 'settled').id, 'settled.id') } };
  if ('board_session' in t) return { board_session: { id: string(object(t.board_session, 'board_session').id, 'board_session.id') as BoardSessionId } };
  if ('session' in t) {
    const session = object(t.session, 'session');
    return { session: { id: sessionId(session.id, 'session.id'), name: string(session.name, 'session.name') } };
  }
  if ('session_path' in t) {
    const path = object(t.session_path, 'session_path');
    return { session_path: { name: string(path.name, 'session_path.name'), directory: string(path.directory, 'session_path.directory') } };
  }
  if ('tag' in t) return null;
  throw new Error('Unknown Go to target.');
}

function marked(value: unknown): GoToText {
  const part = object(value, 'marked text');
  return { text: string(part.text, 'text'), marks: array(part.marks, 'marks').map((mark) => number(mark, 'mark offset')) };
}

export function parseGoToSections(value: unknown): GoToSection[] {
  return array(object(value, 'go_to').sections, 'sections').flatMap((entry) => {
    const section = object(entry, 'section');
    const sent = array(section.rows, 'rows');
    const rows = sent.flatMap((item) => {
      const row = object(item, 'row');
      const picked = target(row.target);
      if (picked === null) return [];
      return [{
        id: string(row.id, 'row.id'), kind: string(row.kind, 'row.kind'), title: marked(row.title), detail: marked(row.detail),
        trailing: string(row.trailing, 'row.trailing'), mark: parseMark(row.mark), target: picked,
        path: row.path === undefined || row.path === null ? null : string(row.path, 'row.path'),
      }];
    });
    // A section of only Tag rows has nothing to show, and its header would stand alone.
    if (sent.length > 0 && rows.length === 0) return [];
    return [{ id: string(section.id, 'section.id'), title: section.title === null ? null : string(section.title, 'section.title'), rows }];
  });
}
