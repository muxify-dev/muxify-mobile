import { PlatformColor, StyleSheet, Text, View } from 'react-native';
import { HostKeyQuestion } from './host-key-question';
import { useEffect, useRef, useState } from 'react';
import { LoadingPass, PaneLoading, usePaneLoading, type PaneAnimation } from '@/components/pane-loading';
import type { Appearance } from '@/constants/app-theme';
import { actionLabel, type Cover, type CoverAction, type Place } from '@/domain/cover';
import { loadingWords, signInRefused } from '@/domain/outage';
import { useOutage } from '@/hooks/use-outage';
import { systemClock } from '@/lib/clock';
import { linkWait, UP, type Link } from '@/tmux/link-watch';

interface ConnectionScreenProps {
  fingerprint?: string;
  animation: PaneAnimation | null;
  cover: Extract<Cover, { kind: 'connection-screen' }>;
  place: Place | null;
  palette: Appearance;
  appearance: 'light' | 'dark';
  onAction: (action: CoverAction) => void;
}

/** A message and its buttons use the space below the M. */
export function ConnectionScreen({ cover, interrupt, switching, tappedAt, hostId, link = UP, ...props }: Omit<ConnectionScreenProps, 'cover' | 'animation'> & {
  cover: ConnectionScreenProps['cover'] | null;
  interrupt?: boolean;
  switching?: boolean;
  tappedAt?: number;
  hostId?: string;
  link?: Link;
}) {
  const waiting = !!(switching || cover) && !cover?.failure;
  const animation = usePaneLoading(!!cover && (!switching || !!cover.failure));
  const opening = waiting ? hostId ?? '' : null;
  // Keep the tap time when the switch picture hands the same open to the Connection Screen.
  const [start, setStart] = useState(() => ({ opening, since: tappedAt ?? systemClock.now() }));
  if (start.opening !== opening || (tappedAt !== undefined && tappedAt !== start.since)) {
    setStart({ opening, since: tappedAt ?? systemClock.now() });
  }
  const loss = linkWait(hostId ?? '', link);
  const outage = useOutage(opening === null ? null : {
    hostId: opening, cause: { kind: 'host' }, refused: false,
    since: loss ? Math.min(start.since, loss.since) : start.since,
  });
  const note = outage ? loadingWords(outage.stage, props.place?.hostName) : null;
  const needsHelp = outage?.stage === 'needs-you';
  const failure = cover?.failure;
  const { place, palette, onAction } = props;
  const reason = failure?.stop === 'authentication' && place ? signInRefused(place.hostName) : failure?.title ?? note;
  const actions: readonly CoverAction[] = failure?.actions ?? (needsHelp ? ['try-again', 'go-home'] : note ? ['go-home'] : []);
  const color = failure || needsHelp ? palette.destructive : PlatformColor('systemOrange');
  const retrying = waiting && (!('retryAt' in link) || link.retryAt <= systemClock.now());
  const retry = useRetry(retrying, hostId);
  const status = cover && failure?.stop === 'key-changed' ? (
    <HostKeyQuestion cover={cover} host={place?.hostName ?? 'this Host'} fingerprint={props.fingerprint} onAction={onAction} />
  ) : reason ? (
    <View style={styles.below} pointerEvents="box-none" testID={switching ? 'switch-status' : undefined}>
      <Text style={{ color, textAlign: 'center' }}>{reason}</Text>
      <View style={styles.buttons}>
        {actions.map((action) => action === 'try-again' || action === 'reconnect' ? (
          <Text key="retry" accessibilityRole="button" disabled={!!retry.text}
            onPress={() => retry.press(() => onAction(action))}
            style={[styles.action, styles.retry, { color: retry.text ? PlatformColor('systemOrange') : palette.controlAccent }]}>
            {retry.text ?? (needsHelp ? 'Try now' : actionLabel(action))}
          </Text>
        ) : (
          <Text key={action} accessibilityRole="button" onPress={() => onAction(action)}
            style={[styles.action, { color: palette.controlAccent }]}>
            {actionLabel(action)}
          </Text>
        ))}
      </View>
    </View>
  ) : null;
  if (switching && !failure) return status;
  return (
    <LoadingPass animation={animation} interrupt={interrupt || !!failure}>
      {cover ? (
        <View testID="connection-screen" style={[StyleSheet.absoluteFill, { backgroundColor: palette.background }]}>
          <PaneLoading animation={animation} color={palette.controlAccent} />
          {status}
        </View>
      ) : null}
    </LoadingPass>
  );
}

function useRetry(active: boolean, hostId?: string) {
  const [attempt, setAttempt] = useState<{ hostId?: string; stage: 'minimum' | 'trying' | 'slow' } | null>(null);
  const pressed = useRef(false);
  const busy = attempt !== null && attempt.hostId === hostId && (attempt.stage === 'minimum' || active);
  if (attempt && !busy) setAttempt(null);
  useEffect(() => {
    if (!busy) return;
    const minimum = systemClock.after(1000, () => setAttempt({ hostId, stage: 'trying' }));
    const slow = systemClock.after(8000, () => setAttempt({ hostId, stage: 'slow' }));
    return () => {
      pressed.current = false;
      systemClock.cancel(minimum);
      systemClock.cancel(slow);
    };
  }, [busy, hostId]);
  const press = (onPress: () => void) => {
    if (pressed.current) return;
    pressed.current = true;
    setAttempt({ hostId, stage: 'minimum' });
    onPress();
  };
  return { press, text: busy ? attempt.stage === 'slow' ? 'Still trying…' : 'Trying now…' : null };
}

const styles = StyleSheet.create({
  retry: { minWidth: 140, textAlign: 'center' },
  below: { position: 'absolute', top: '50%', marginTop: 104, left: 12, right: 12, alignItems: 'center' },
  buttons: { flexDirection: 'row', justifyContent: 'center' },
  action: { paddingHorizontal: 10, minHeight: 44, lineHeight: 44 },
});
