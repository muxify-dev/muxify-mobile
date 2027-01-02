import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ConnectionScreen } from '@/components/connection-screen';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { coverOf, type Cover } from '@/domain/cover';
import { LOOKUP_START, reconnect, type Lookup } from '@/domain/reconnect';
import { findHostOfMachine, parseSelectLink, type SelectLink } from '@/domain/select-link';
import { useCoverAction } from '@/hooks/use-cover-action';
import { sessionVisit } from '@/hooks/use-route-session';
import { describeError } from '@/lib/describe-error';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import type { Host } from '@/storage/records';
import type { TopicId } from '@/topics/environment';
import { chooseTopicSession } from '@/topics/open-topic';
import { readTopic } from '@/topics/read-topic';

const say = speakingAs(deviceLog(), 'select-link');

/**
 * `muxify://select?host=<machine>&session=<name>`, or `topic=<id>` in place of the Session: the link that another
 * program gives for a Session on any device. It knows no Host id, so this screen finds the Host and the Session, and
 * then the Terminal Screen takes its place. The Attach that the app holds stays as it is until then. A link that leads
 * nowhere stops here and says why. It only navigates.
 */
export default function SelectScreen() {
  const link = parseSelectLink(useLocalSearchParams());
  // A second link that comes while the first one waits starts a new search.
  return <Search key={JSON.stringify(link)} {...link} />;
}

function Search({ machine, session, topic }: SelectLink) {
  const router = useRouter();
  const { palette, appearance } = useSettings();
  const [host, setHost] = useState<Host | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [lookup, setLookup] = useState<Lookup>(LOOKUP_START);
  const [attempt, setAttempt] = useState(0);
  const tryAgain = useCallback(() => setAttempt((before) => before + 1), []);

  useEffect(() => {
    let left = false;
    const open = (on: Host, name: string) => {
      if (left) return;
      // Over Home and nothing else, whatever screen the link came over, so that Back goes to Home.
      router.dismissTo('/');
      router.push({ pathname: '/terminal', params: { hostId: on.id, session: name, ...(topic ? { topicId: topic } : {}) } });
    };
    const stop = (reason: string) => {
      say(`stopped: ${reason}`);
      if (!left) setMissing(reason);
    };
    void (async () => {
      const store = deviceHostStore();
      const found = findHostOfMachine(await store.load(), machine);
      if (left) return;
      if (!found) return stop(machine ? `No Host named ${machine} is saved and turned on.` : 'This link names no Host.');
      setHost(found);
      if (session) {
        await reconnect({
          session,
          visit: sessionVisit(found, say),
          attach: async () => open(found, session),
          progress: (next) => { if (!left) setLookup(next); },
        });
      } else if (topic) {
        const read = await readTopic(found.id, topic as TopicId);
        if (read.kind === 'failed') return stop(read.error);
        const chosen = chooseTopicSession(read.topic, found.id, await store.recentSessionsFor(found.id),
          await store.placeFor(found.id, { kind: 'topic', topicId: read.topic.id }));
        if (!chosen) return stop(`${read.topic.label} has no live Session on ${found.displayName}.`);
        open(found, chosen.name);
      } else stop('This link names no Session.');
    })().catch((error) => stop(describeError(error)));
    return () => { left = true; };
  }, [router, machine, session, topic, attempt]);

  const place = { hostName: host?.displayName ?? '', session };
  const cover = coverOf({ missing, lookup, attach: null, place });
  const opening = { missing, lookup, hostName: place.hostName, session, topicId: null, tryAgain };
  const onAction = useCoverAction({ opening, attach: null, hostId: host?.id, chooseSession: noChooser, say });

  return (
    <View style={[styles.fill, { backgroundColor: palette.background }]}>
      <ConnectionScreen
        cover={cover.kind === 'connection-screen' ? withoutChooser(cover) : null}
        place={host ? place : null}
        hostId={host?.id}
        fingerprint={lookup.kind === 'failed' && lookup.step === 'checking-host-key' ? lookup.fingerprint : undefined}
        palette={palette}
        appearance={appearance}
        onAction={onAction}
      />
    </View>
  );
}

type Shown = Extract<Cover, { kind: 'connection-screen' }>;

/** Choose a Session is the Title Sheet of a Terminal Screen, which this is not: Go Home shows the Host's Sessions. */
function withoutChooser(cover: Shown): Shown {
  return cover.failure?.stop === 'session-ended' ? { ...cover, failure: { ...cover.failure, actions: ['go-home'] } } : cover;
}

function noChooser() {}

const styles = StyleSheet.create({ fill: { flex: 1 } });
