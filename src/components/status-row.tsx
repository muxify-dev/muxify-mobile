import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { statusLine, type ActiveCounts } from '@/chat/chat-rows';
import type { AgentStatus } from '@/chat/conversation';
import { CHAT_COLOURS } from '@/constants/app-theme';
import { systemClock, type Timer } from '@/lib/clock';

const STATUS_SYMBOL: Record<AgentStatus, SFSymbol> = {
  working: 'arrow.triangle.2.circlepath',
  blocked: 'hand.raised.fill',
  done: 'checkmark.circle.fill',
  failed: 'xmark.octagon.fill',
};

/**
 * The last row: the Status with its mark, the time since it changed (it ticks while it shows) and the
 * sub-agents, shells and Monitors that run. With any, it is a button that opens their list; with none, it is plain text.
 */
export function StatusRow({ agent, status, autoReview, since, clockOffset, active, onActive }: {
  agent: string | null;
  status: AgentStatus | null;
  autoReview: boolean;
  since: number;
  clockOffset: number;
  active: ActiveCounts;
  onActive: () => void;
}) {
  const [now, setNow] = useState(() => systemClock.now());
  useEffect(() => {
    let timer: Timer = systemClock.after(30_000, function tick() {
      setNow(systemClock.now());
      timer = systemClock.after(30_000, tick);
    });
    return () => systemClock.cancel(timer);
  }, []);
  const line = statusLine({ agent, status, autoReview, since, now: now + clockOffset, active });
  const anyActive = active.subagents + active.shells + active.monitors > 0;
  const content = (
    <>
      {status === null ? null : <SymbolView name={STATUS_SYMBOL[status]} tintColor={CHAT_COLOURS.secondaryLabel} size={13} style={styles.statusMark} />}
      <Text style={[styles.statusText, { color: CHAT_COLOURS.secondaryLabel }]}>{line}</Text>
      {!anyActive ? null : <SymbolView name="chevron.up" tintColor={CHAT_COLOURS.secondaryLabel} size={10} style={styles.chevron} />}
    </>
  );
  return !anyActive ? (
    <View style={styles.status} testID="chat-status">{content}</View>
  ) : (
    <Pressable
      onPress={onActive}
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint="Lists what runs"
      style={styles.status}
      testID="chat-status">
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  statusMark: { width: 13, height: 13 },
  statusText: { fontSize: 13, flexShrink: 1 },
  chevron: { width: 12, height: 12 },
});
