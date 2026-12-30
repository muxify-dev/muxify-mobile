import { refuse, then, unsure, value, type Ask } from './ask';
import { openTopics, type TopicId } from './environment';
import { changeTopic, createTopic, listingRead } from './host-writes';
import { emptyTopicTitled } from './new-topic';

/** If creation finished while the user typed, the next Save renames that Topic. */
export function saveTitle(made: TopicId | null, title: string): Ask<TopicId> {
  if (!made) return then(createTopic(title), (answer) => value(answer.topic));
  return then(changeTopic(made, { field: 'title', title }), (answer) => {
    if (answer.kind === 'in-doubt') return unsure(answer.reason);
    if (answer.kind === 'refused') return refuse(answer.reason);
    return value(made);
  });
}

export function checkTitle(made: TopicId | null, title: string): Ask<TopicId> {
  return then(listingRead, (listing, host) => {
    const topic = made
      ? openTopics(listing).find((topic) => topic.id === made && topic.label === title)?.id
      : emptyTopicTitled(listing, title);
    return topic === undefined ? refuse(`${title} is not on ${host.displayName}. Save ${made ? 'renames' : 'creates'} it.`) : value(topic);
  });
}
