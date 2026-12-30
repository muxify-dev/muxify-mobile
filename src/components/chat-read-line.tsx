import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useWaitRule } from '@/hooks/use-wait-rule';
import { systemClock, type Timer } from '@/lib/clock';

/** The space stays above the first message even when the Host has answered. */
export function ChatReadLine({ read, loading, adapter, leave }: {
  read: { isPending: boolean; error: { reason: string } | null; retry: () => void };
  loading: string;
  adapter?: { reason: string; restarts: boolean } | null;
  leave?: { label: string; onPress: () => void };
}) {
  const waiting = useWaitRule(read.isPending);
  const [attempt, setAttempt] = useState<'minimum' | 'pending' | 'slow' | null>(null);
  const timers = useRef<Timer[]>([]);
  const busy = useRef(false);
  const trying = attempt === 'minimum' || (attempt !== null && read.isPending);
  if (!trying && attempt !== null) setAttempt(null);
  useEffect(() => () => timers.current.forEach(systemClock.cancel), []);
  const retry = () => {
    if (busy.current || read.isPending || trying) return;
    busy.current = true;
    timers.current.forEach(systemClock.cancel);
    setAttempt('minimum');
    timers.current = [
      systemClock.after(1000, () => { busy.current = false; setAttempt('pending'); }),
      systemClock.after(8000, () => setAttempt((last) => last && 'slow')),
    ];
    read.retry();
  };
  const error = !trying && read.error;
  const text = adapter ? adapter.reason : trying ? attempt === 'slow' ? 'Still trying…' : 'Trying again…'
    : error ? error.reason : waiting ? loading : null;
  const label = adapter ? leave?.label : error ? 'Try again' : null;
  return (
    <View pointerEvents="box-none" style={{ height: 32, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {text ? <Text pointerEvents="none" testID={adapter ? 'chat-adapter' : error ? 'chat-read-error' : 'chat-reading'}
        numberOfLines={1} style={{ flex: 1, color: adapter || error ? '#ed453c' : '#cc8100' }}>{text}</Text> : null}
      {adapter?.restarts ? <Text pointerEvents="none" style={{ color: '#cc8100' }}>Restarting…</Text> : null}
      {label ? <Pressable onPress={adapter ? leave?.onPress : retry} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}>
        <Text style={{ color: '#287fdb' }}>{label}</Text>
      </Pressable> : null}
    </View>
  );
}
