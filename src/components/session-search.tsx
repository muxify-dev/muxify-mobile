import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ConnectionScreen } from '@/components/connection-screen';
import { coverOf, type Cover } from '@/domain/cover';
import { LOOKUP_START, reconnect, type Lookup } from '@/domain/reconnect';
import { useCoverAction } from '@/hooks/use-cover-action';
import { sessionVisit } from '@/hooks/use-route-session';
import { describeError } from '@/lib/describe-error';
import { useBackName } from '@/navigation/use-back-name';
import { useSettings } from '@/settings/settings-context';
import type { Host } from '@/storage/records';

/** What a search looks for: a Session that the Host may no longer have, or one that it just named. */
export type Target =
  | { kind: 'look'; host: Host; session: string }
  | { kind: 'found'; host: Host; session: string }
  | { kind: 'nowhere'; reason: string; host?: Host };

/**
 * The screen between a link, or Back from one, and the Session it leads to. It
 * finds the Session and calls `arrive`. When the way leads nowhere, it stops
 * here and says why. `session` is the name to show meanwhile.
 */
export function SessionSearch({ find, arrive, session, say }: {
  find: () => Promise<Target>;
  /** Opens the Session. `isCurrent` turns false when the user leaves this screen. */
  arrive: (host: Host, session: string, isCurrent: () => boolean) => Promise<void> | void;
  session: string;
  say: (line: string) => void;
}) {
  useBackName();
  const { palette, appearance } = useSettings();
  const [host, setHost] = useState<Host | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [lookup, setLookup] = useState<Lookup>(LOOKUP_START);
  const [attempt, setAttempt] = useState(0);
  const tryAgain = useCallback(() => setAttempt((before) => before + 1), []);

  useEffect(() => {
    let left = false;
    const isCurrent = () => !left;
    const stop = (reason: string) => {
      say(`stopped: ${reason}`);
      if (!left) setMissing(reason);
    };
    void (async () => {
      const target = await find();
      if (left) return;
      if (target.host) setHost(target.host);
      if (target.kind === 'nowhere') return stop(target.reason);
      if (target.kind === 'found') return arrive(target.host, target.session, isCurrent);
      await reconnect({
        session: target.session,
        visit: sessionVisit(target.host, say),
        attach: async () => { if (!left) await arrive(target.host, target.session, isCurrent); },
        progress: (next) => { if (!left) setLookup(next); },
      });
    })().catch((error) => stop(describeError(error)));
    return () => { left = true; };
  }, [find, arrive, say, attempt]);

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
