import { useLocalSearchParams, useNavigation, type NativeStackNavigationProp } from 'expo-router';
import { useCallback } from 'react';

import { matchKey } from '@/browser/match-key';
import { SessionSearch, type Target } from '@/components/session-search';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { findHostOfMachine, parseSelectLink, type SelectLink } from '@/domain/select-link';
import { placeOf, stackAfterLink, type LeftPlace } from '@/navigation/link-stack';
import { resetStack } from '@/navigation/reset-stack';
import { deviceHostStore } from '@/storage/device-store';
import { placeOwner, type Host } from '@/storage/records';
import type { Attach } from '@/tmux/attach';
import { useAttachHolder } from '@/tmux/attach-context';
import type { TopicId } from '@/topics/environment';
import { chooseTopicSession } from '@/topics/open-topic';
import { readTopic } from '@/topics/read-topic';

const say = speakingAs(deviceLog(), 'select-link');

/**
 * `muxify://select?host=<machine>&session=<name>`, or `topic=<id>` in place of the Session: the link that another
 * program gives for a Session on any device. It knows no Host id, so this screen finds the Host and the Session, and
 * then the Terminal Screen takes its place, over the screens the user was on (ADR 0118). The Attach that the app holds
 * stays as it is until then. A link that leads nowhere stops here and says why. It only navigates.
 */
export default function SelectScreen() {
  const link = parseSelectLink(useLocalSearchParams());
  // A second link that comes while the first one waits starts a new search.
  return <LinkSearch key={JSON.stringify(link)} {...link} />;
}

function LinkSearch({ machine, session, topic }: SelectLink) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const holder = useAttachHolder();

  const find = useCallback(async (): Promise<Target> => {
    const store = deviceHostStore();
    const host = findHostOfMachine(await store.load(), machine);
    if (!host) return { kind: 'nowhere', reason: machine ? `No Host named ${machine} is saved and turned on.` : 'This link names no Host.' };
    if (session) return { kind: 'look', host, session };
    if (!topic) return { kind: 'nowhere', host, reason: 'This link names no Session.' };
    const read = await readTopic(host.id, topic as TopicId);
    if (read.kind === 'failed') return { kind: 'nowhere', host, reason: read.error };
    const chosen = chooseTopicSession(read.topic, host.id, await store.recentSessionsFor(host.id),
      await store.placeFor(host.id, { kind: 'topic', topicId: read.topic.id }));
    return chosen ? { kind: 'found', host, session: chosen.name }
      : { kind: 'nowhere', host, reason: `${read.topic.label} has no live Session on ${host.displayName}.` };
  }, [machine, session, topic]);

  const arrive = useCallback(async (host: Host, name: string, isCurrent: () => boolean) => {
    const onPage = navigation.getState().routes.some((route) => route.name === 'web-view');
    const left = await placeLeft(holder.current(), onPage);
    if (!isCurrent()) return;
    const routes = stackAfterLink(navigation.getState().routes, left,
      { name: 'terminal', params: { hostId: host.id, session: name, topicId: topic || null } });
    say(`opens over ${routes.slice(0, -1).map((route) => route.name).join(', ')}`);
    resetStack(navigation, routes);
  }, [navigation, holder, topic]);

  return <SessionSearch find={find} arrive={arrive} session={session} say={say} />;
}

/** The place on screen under the link. The Place of the Session has the page that the Web View shows, and where it is. */
async function placeLeft(attach: Attach | null, onPage: boolean): Promise<LeftPlace | null> {
  if (!attach || !onPage) return placeOf(attach, null, '');
  const store = deviceHostStore();
  const { sessionName, topic } = attach.state();
  const tab = (await store.placeFor(attach.hostId, placeOwner(topic?.id ?? null, sessionName)))?.tab ?? null;
  const titles = await store.pageTitlesFor(attach.hostId);
  return placeOf(attach, tab, tab ? titles.get(matchKey(tab.page)) ?? '' : '');
}
