import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';

import { placeTabRoute } from '@/browser/place-tab-route';
import { SessionSearch, type Target } from '@/components/session-search';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { placeOfLastPlace } from '@/domain/reconnect';
import { isAt, readReturn, type ReturnParams } from '@/navigation/link-stack';
import { deviceHostStore } from '@/storage/device-store';
import { findEnabledHost, type Host } from '@/storage/records';
import { useAttachHolder, useOpenSession } from '@/tmux/attach-context';
import type { TopicId } from '@/topics/environment';

const say = speakingAs(deviceLog(), 'return-to');

/**
 * Stands in the stack for a place that the user left by a link. The app holds
 * one Attach, so the place's own screen cannot wait there. When Back shows this
 * screen, it opens the Session again, and the Terminal Screen or the Web View
 * takes its place. See ADR 0118.
 */
export default function ReturnScreen() {
  const params = useLocalSearchParams<Partial<ReturnParams>>();
  // Under another screen it waits and asks the Host nothing.
  return useIsFocused() ? <ReturnSearch params={params} /> : null;
}

function ReturnSearch({ params }: { params: Partial<ReturnParams> }) {
  const router = useRouter();
  const holder = useAttachHolder();
  const openSession = useOpenSession();
  // By its text: the params are a new object in each render.
  const key = JSON.stringify(params);
  const place = useMemo(() => readReturn(JSON.parse(key) as Partial<ReturnParams>), [key]);

  const find = useCallback(async (): Promise<Target> => {
    const host = findEnabledHost(await deviceHostStore().load(), place.hostId);
    if (!host) return { kind: 'nowhere', reason: 'This Host is no longer saved.' };
    return { kind: isAt(holder.current(), place) ? 'found' : 'look', host, session: place.session };
  }, [holder, place]);

  const arrive = useCallback(async (host: Host, session: string, isCurrent: () => boolean) => {
    const { topicId, tab } = place;
    const last = placeOfLastPlace(await deviceHostStore().load(), place);
    if (!isCurrent()) return;
    // Also when the Attach is there already: a quick Back can come before the
    // link's Session has opened, and only a new request stops that one.
    await openSession({ hostId: host.id, isCurrent, destination: {
      sessionName: session,
      topic: topicId ? { id: topicId as TopicId, seed: null } : null,
      restore: last && { ...last, tab },
    } });
    if (!isCurrent()) return;
    say(tab ? `back to the page ${tab.page}` : `back to ${session}`);
    router.replace(tab ? placeTabRoute(tab) : '/terminal');
  }, [openSession, place, router]);

  return <SessionSearch find={find} arrive={arrive} session={place.session} say={say} />;
}
