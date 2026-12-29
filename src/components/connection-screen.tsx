import { HStack, Image, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityElement, accessibilityLabel, font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import { HostKeyQuestion } from './host-key-question';
import { useState } from 'react';
import { PlatformColor, StyleSheet, Text as Label, View } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';

import { LoadingPass, PaneLoading, usePaneLoading, type PaneAnimation } from '@/components/pane-loading';
import { UnavailableView } from '@/components/unavailable-view';
import type { Appearance } from '@/constants/app-theme';
import { actionLabel, type Cover, type CoverAction, type Place, type StepMark, type Stop } from '@/domain/cover';
import { loadingWords, signInRefused } from '@/domain/outage';
import { reconnectStepLabel } from '@/domain/reconnect';
import { useOutage } from '@/hooks/use-outage';
import { systemClock } from '@/lib/clock';
import { linkWait, UP, type Link } from '@/tmux/link-watch';

interface ConnectionScreenProps {
  fingerprint?: string;
  animation: PaneAnimation | null;
  cover: Extract<Cover, { kind: 'connection-screen' }>;
  /** The Session and Host it is for, or null when there is no Host to name. */
  place: Place | null;
  palette: Appearance;
  appearance: 'light' | 'dark';
  onAction: (action: CoverAction) => void;
}

/**
 * The Cover while nothing has been painted: a first connect, a cold-start
 * reconnect, a failure before the first paint, and a Host that is not saved.
 *
 * Apple's loading and error layout (ADR 0093). A wait shows the M, the title
 * and every step, the ones done ticked and the current one marked, and says
 * under the title when it takes too long (ADR 0110). A failure
 * is a symbol for its kind of Stop, its title and reason, and the steps up to
 * the one that failed. Drawn over the Terminal Screen rather than pushed as its
 * own, and over the Web View that a cold start opens for a Place with a Tab,
 * so the screen under it is already the one the user lands on. Go Home is
 * there at every step. A failure stays, with its reason and the actions for
 * it: nothing here tries again by itself.
 */
export function ConnectionScreen({ cover, interrupt, switching, tappedAt, hostId, link = UP, ...props }: Omit<ConnectionScreenProps, 'cover' | 'animation'> & {
  cover: ConnectionScreenProps['cover'] | null;
  interrupt?: boolean;
  switching?: boolean;
  tappedAt?: number;
  hostId?: string;
  link?: Link;
}) {
  const waiting = !!(switching || cover) && !cover?.failure;
  const animation = usePaneLoading(waiting && !switching);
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
  if (switching && !cover?.failure) {
    return note ? (
      <View style={styles.below} pointerEvents="box-none" testID="switch-status">
        <Label style={{ color: needsHelp ? props.palette.destructive : PlatformColor('systemOrange'), textAlign: 'center' }}>{note}</Label>
        <View style={styles.actions}>
          {needsHelp && <Label accessibilityRole="button" onPress={() => props.onAction('try-again')}
            style={[styles.action, { color: props.palette.controlAccent }]}>Try now</Label>}
          <Label accessibilityRole="button" onPress={() => props.onAction('go-home')}
            style={[styles.action, { color: props.palette.controlAccent }]}>Go Home</Label>
        </View>
      </View>
    ) : null;
  }
  return (
    <LoadingPass animation={animation} interrupt={interrupt || !!cover?.failure}>
      {cover ? <ConnectionContent {...props} cover={cover} animation={animation} note={note} needsHelp={needsHelp} /> : null}
    </LoadingPass>
  );
}

function ConnectionContent({ fingerprint, cover, place, palette, appearance, onAction, animation, note, needsHelp }: ConnectionScreenProps & { note: string | null; needsHelp: boolean }) {
  const { failure } = cover;
  if (failure?.stop === 'key-changed') {
    return <HostKeyQuestion cover={cover} host={place?.hostName ?? 'this Host'} fingerprint={fingerprint} onAction={onAction} />;
  }
  const steps = failure ? cover.steps?.filter((mark) => mark.state !== 'waiting') : cover.steps;
  return (
    <UnavailableView
      lead={failure ? { kind: 'failure', symbol: STOP_SYMBOLS[failure.stop] } : {
        kind: 'wait',
        content: <PaneLoading animation={animation} color={palette.controlAccent} />,
      }}
      title={failure?.stop === 'authentication' && place ? signInRefused(place.hostName) : failure?.title ?? cover.title}
      subtitle={place ? `${place.session} on ${place.hostName}` : null}
      description={failure?.stop === 'authentication' ? undefined : failure?.reason}
      note={failure ? undefined : note}
      noteColor={needsHelp ? '#ff3b30' : '#ff9500'}
      detail={steps && steps.length > 0 ? <Steps steps={steps} palette={palette} /> : null}
      actions={[
        ...(needsHelp ? [{ label: 'Try now', onPress: () => onAction('try-again') }] : []),
        ...cover.actions.map((action) => ({ label: actionLabel(action), onPress: () => onAction(action) })),
      ]}
      background={palette.background}
      accent={palette.controlAccent}
      appearance={appearance}
      testID="connection-screen"
    />
  );
}

/** The symbol of each kind of Stop, as iOS's own error screens show one. */
const STOP_SYMBOLS: Record<Stop, SFSymbol> = {
  'transport-lost': 'wifi.exclamationmark',
  'host-unreachable': 'wifi.exclamationmark',
  authentication: 'person.crop.circle.badge.exclamationmark',
  'host-key': 'exclamationmark.shield',
  'key-changed': 'exclamationmark.shield',
  'tmux-unavailable': 'terminal',
  'session-ended': 'exclamationmark.triangle',
  'host-missing': 'exclamationmark.triangle',
  'user-closed': 'exclamationmark.triangle',
  unknown: 'exclamationmark.triangle',
};

function Steps({ steps, palette }: { steps: readonly StepMark[]; palette: Appearance }) {
  return (
    <VStack alignment="leading" spacing={10}>
      {steps.map((mark) => (
        <StepRow key={mark.step} mark={mark} palette={palette} />
      ))}
    </VStack>
  );
}

/** One step, as one accessibility element that says the step and its state. */
function StepRow({ mark, palette }: { mark: StepMark; palette: Appearance }) {
  const label = reconnectStepLabel(mark.step);
  const { state } = mark;
  const symbolStyle: SymbolStyle =
    state === 'done'
      ? { type: 'color', color: palette.controlAccent }
      : state === 'failed'
        ? { type: 'color', color: palette.destructive }
        : { type: 'hierarchical', style: state === 'at' ? 'primary' : 'tertiary' };
  return (
    <HStack spacing={8} modifiers={[accessibilityElement('ignore'), accessibilityLabel(`${label}, ${STATE_WORDS[state]}`)]}>
      <Image systemName={STATE_SYMBOLS[state]} modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundStyle(symbolStyle)]} />
      <Text
        modifiers={[
          font({ textStyle: 'footnote', weight: state === 'at' ? 'semibold' : 'regular' }),
          foregroundStyle({ type: 'hierarchical', style: state === 'waiting' ? 'tertiary' : 'primary' }),
        ]}>
        {label}
      </Text>
    </HStack>
  );
}

type SymbolStyle = Parameters<typeof foregroundStyle>[0];

const STATE_SYMBOLS: Record<StepMark['state'], SFSymbol> = {
  done: 'checkmark.circle.fill',
  at: 'ellipsis.circle.fill',
  failed: 'xmark.circle.fill',
  waiting: 'circle',
};

const STATE_WORDS = { done: 'done', at: 'in progress', failed: 'failed', waiting: 'waiting' };

const styles = StyleSheet.create({
  below: { position: 'absolute', top: '50%', marginTop: 104, left: 12, right: 12, alignItems: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'center' },
  action: { paddingHorizontal: 10, minHeight: 44, lineHeight: 44 },
});
