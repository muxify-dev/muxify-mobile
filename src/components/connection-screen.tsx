import { HStack, Image, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityElement, accessibilityLabel, font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'sf-symbols-typescript';

import { LoadingPass, PaneLoading, usePaneLoading, type PaneAnimation } from '@/components/pane-loading';
import { UnavailableView } from '@/components/unavailable-view';
import type { Appearance } from '@/constants/app-theme';
import { actionLabel, type Cover, type CoverAction, type Place, type StepMark, type Stop } from '@/domain/cover';
import { reconnectStepLabel } from '@/domain/reconnect';
import { useWaitNote } from '@/hooks/use-wait-note';

interface ConnectionScreenProps {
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
export function ConnectionScreen({ cover, interrupt, ...props }: Omit<ConnectionScreenProps, 'cover' | 'animation'> & {
  cover: ConnectionScreenProps['cover'] | null;
  interrupt?: boolean;
}) {
  const waiting = !!cover && !cover.failure;
  const animation = usePaneLoading(waiting);
  const note = useWaitNote(waiting);
  return (
    <LoadingPass animation={animation} interrupt={interrupt || !!cover?.failure}>
      {cover ? <ConnectionContent {...props} cover={cover} animation={animation} note={note} /> : null}
    </LoadingPass>
  );
}

function ConnectionContent({ cover, place, palette, appearance, onAction, animation, note }: ConnectionScreenProps & { note: string | null }) {
  const { failure } = cover;
  const steps = failure ? cover.steps?.filter((mark) => mark.state !== 'waiting') : cover.steps;
  return (
    <UnavailableView
      lead={failure ? { kind: 'failure', symbol: STOP_SYMBOLS[failure.stop] } : {
        kind: 'wait',
        content: <PaneLoading animation={animation} color={palette.controlAccent} />,
      }}
      title={failure ? failure.title : cover.title}
      subtitle={place ? `${place.session} on ${place.hostName}` : null}
      description={failure?.reason}
      note={failure ? undefined : note}
      detail={steps && steps.length > 0 ? <Steps steps={steps} palette={palette} /> : null}
      actions={cover.actions.map((action) => ({ label: actionLabel(action), onPress: () => onAction(action) }))}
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
