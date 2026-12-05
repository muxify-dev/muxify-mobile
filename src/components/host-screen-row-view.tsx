import { Button, ContextMenu, HStack, Image, Menu, ProgressView, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundColor,
  frame,
  opacity,
} from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'expo-symbols';
import type { ReactElement } from 'react';

import { TAPPABLE_ROW } from '@/components/tappable-row';
import { MarkImage, TagMarks } from '@/components/topic-marks';
import type { Appearance } from '@/constants/app-theme';
import { TRYING_AGAIN } from '@/components/host-read-row';
import { actionLabel } from '@/domain/cover';
import { menuCard, type BoardSessionRow, type CardRow, type HostScreenRow, type OpenableRow, type SessionRow } from '@/domain/host-screen';
import type { AttachPhase } from '@/tmux/attach';
import { phaseLabel } from '@/tmux/attach-labels';
import { timeAgo } from '@/lib/relative-time';
import { cardKey } from '@/topics/board-card';
import { BENCH_LINE_ICON, BENCH_LINE_LABEL, type BenchLineOffer } from '@/topics/bench-line';
import { cardMenu, type CardMenuEntry, type CardMenuItem } from '@/topics/card-menu';
import { TOPIC_ACTION_ICON, TOPIC_ACTION_LABEL, type CardAction } from '@/topics/topic-action';
import { MENU_ITEM, sessionActions, type NamedSession, type SessionAction } from '@/topics/session-action';
import { WAKE_LABEL, type Wake } from '@/topics/wake-topic';
import { systemClock } from '@/lib/clock';

export type TopicRow = Extract<HostScreenRow, { kind: 'topic' }>;

/** What a tap on a row does is the screen's to say; the row only draws. */
export interface RowActions {
  onOpenSession: (name: string) => void;
  onOpenTopic: (row: TopicRow) => void;
  /** Opens a Board Session's card. A screen that does not pass it leaves the card untappable. */
  onOpenBoardSession?: (row: BoardSessionRow) => void;
  /** Whether a card by its `cardKey`, or a Session row by its id, waits on something: its Session opening, or a write to the Host. */
  isBusy?: (id: string) => boolean;
  /** Whether the Session of this name is opening from a tap on its row. */
  isOpening?: (name: string) => boolean;
  /** Wakes a Dormant card from its long-press menu. A screen that does not pass it gives a Dormant card no wake items. */
  onWake?: (row: CardRow, wake: Wake) => void;
  /** Sends one order of the long-press menu. A screen that does not pass it gives the card no order items. */
  onCardAction?: (row: CardRow, action: CardAction) => void;
  /** The moves of the Bench line that a card's long-press menu offers. A screen that does not pass it gives the card none. */
  benchLineOffers?: (row: CardRow) => BenchLineOffer[];
  /** Sends one move of the Bench line from a card's long-press menu. */
  onBenchLine?: (row: CardRow, offer: BenchLineOffer) => void;
  /** Starts a move of the card from its long-press menu. A screen that does not pass it gives the card no Move… item. */
  onMove?: (row: CardRow) => void;
  /** Opens Edit Topic from the Topic card's long-press menu. A screen that does not pass it gives the card no Edit Topic… item. */
  onEditTopic?: (row: TopicRow) => void;
  /** Opens Add a Session from the Topic card's long-press menu. A screen that does not pass it gives the card no Add a Session… item. */
  onAddSession?: (row: TopicRow) => void;
  /** Asks how to Settle the Topic, from its long-press menu. A screen that does not pass it gives the card no Settle… item. */
  onSettle?: (row: TopicRow) => void;
  /** Asks how to Forget the Topic, from its long-press menu. A screen that does not pass it gives the card no Forget… item. */
  onForget?: (row: TopicRow) => void;
  /**
   * Sends one Action of the long-press menu of a Session row or of a live
   * Board Session's card. A screen that does not pass it, or a row the Host
   * Server has not described, has no Session Actions.
   */
  onSessionAction?: (session: NamedSession, action: SessionAction) => void;
  onToggle: (row: OpenableRow) => void;
  onRetry: () => void;
  /** True from the tap on Try again or Retry until its result: the row says so, and the button is off. */
  retrying?: boolean;
}

/**
 * How a row draws while the user moves a card. The picked card says so,
 * a target is one button that says what a tap does, and any other row takes
 * nothing. In none of them does a tap open a Topic or a Session.
 */
export type MoveRole =
  | { kind: 'picked' }
  | {
      kind: 'target';
      label: string;
      /**
       * The card the label acts on, when it is not the row's own: the picked
       * card, which the Bench row's Bench or Unbench takes across the line.
       */
      card?: string;
      onPress: () => void;
    }
  | { kind: 'none' };

/** A key for a row among its siblings, unique within one section. */
export function rowKey(row: HostScreenRow, index: number): string {
  switch (row.kind) {
    case 'session':
      return row.name;
    case 'topic':
      return row.id;
    case 'board-session':
      return cardKey(row.card);
    case 'unknown-card':
      return `card:${index}`;
    default:
      return row.kind;
  }
}

/**
 * One row of the Host Screen, drawn the same wherever a Host Screen row shows:
 * on the Host Screen itself and in a Host's section of Home.
 */
export function HostScreenRowView({
  row,
  palette,
  attached,
  actions,
  move,
}: {
  row: HostScreenRow;
  palette: Appearance;
  /** The phase of the Attach on this Session, or undefined when it is not. */
  attached?: AttachPhase;
  actions: RowActions;
  /** Set while the user moves a card. */
  move?: MoveRole;
}) {
  if (move !== undefined) {
    const face = moveFace(row, palette);
    if (face !== null) return <MovingRow face={face} move={move} palette={palette} />;
  }
  switch (row.kind) {
    case 'session':
      return (
        <SessionRowView
          row={row}
          palette={palette}
          attached={attached}
          busy={(row.onHost !== undefined && (actions.isBusy?.(row.onHost.id) ?? false)) || (actions.isOpening?.(row.name) ?? false)}
          onPress={() => actions.onOpenSession(row.name)}
          onAction={actions.onSessionAction}
        />
      );
    case 'checking':
      return (
        <HStack spacing={10} modifiers={[frame({ maxWidth: 3000 })]}>
          <ProgressView />
          <Text modifiers={[font({ size: 15 }), foregroundColor(palette.secondaryLabel)]}>
            {row.text}
          </Text>
          <Spacer />
        </HStack>
      );
    case 'refused':
      return (
        <VStack
          spacing={8}
          alignment="leading"
          modifiers={[frame({ maxWidth: 3000, alignment: 'leading' })]}>
          <HStack spacing={8}>
            <Image systemName="exclamationmark.triangle" size={15} color={palette.destructive} />
            <Text modifiers={[font({ size: 15 }), foregroundColor(palette.destructive)]}>
              {row.message}
            </Text>
            <Spacer />
          </HStack>
          <TryAgain onPress={actions.onRetry} running={actions.retrying === true} palette={palette} />
        </VStack>
      );
    case 'not-updated': {
      // Read at each draw, so the age is as old as the list when the screen next changes.
      const age = timeAgo(new Date(row.at), new Date(systemClock.now()));
      return (
        <VStack
          spacing={4}
          alignment="leading"
          modifiers={[frame({ maxWidth: 3000, alignment: 'leading' })]}>
          <HStack spacing={8}>
            <Image systemName="clock.badge.exclamationmark" size={15} color={palette.secondaryLabel} />
            <Text modifiers={[font({ size: 15 }), foregroundColor(palette.secondaryLabel)]}>
              {`Not updated · ${age}`}
            </Text>
            <Spacer />
            {actions.retrying ? <ProgressView /> : null}
            <Button
              label="Retry"
              onPress={actions.onRetry}
              modifiers={[
                buttonStyle('plain'), font({ size: 15 }), disabled(actions.retrying === true),
                accessibilityLabel(actions.retrying ? `Retry, in progress: not updated, ${age}` : `Retry: not updated, ${age}`),
              ]}
            />
          </HStack>
          <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>{row.message}</Text>
        </VStack>
      );
    }
    case 'host-problem':
      return (
        <VStack
          spacing={8}
          alignment="leading"
          modifiers={[frame({ maxWidth: 3000, alignment: 'leading' })]}>
          <HStack spacing={8}>
            <Image systemName="exclamationmark.triangle" size={15} color={palette.destructive} />
            <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundColor(palette.destructive)]}>
              {row.title}
            </Text>
            <Spacer />
          </HStack>
          {row.detail ? (
            <Text modifiers={[font({ size: 15 }), foregroundColor(palette.secondaryLabel)]}>{row.detail}</Text>
          ) : null}
          <TryAgain onPress={actions.onRetry} running={actions.retrying === true} palette={palette} />
        </VStack>
      );
    case 'note':
      return (
        <Text modifiers={[font({ size: 15 }), foregroundColor(palette.secondaryLabel)]}>
          {row.text}
        </Text>
      );
    case 'topic': {
      const card = (
        <Button
          onPress={() => actions.onOpenTopic(row)}
          modifiers={[buttonStyle('plain'), accessibilityLabel(`Topic ${row.label}`)]}>
          <HStack
            spacing={12}
            modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(row.dimmed ? 0.5 : 1)]}>
            {actions.isBusy?.(row.id) ? <ProgressView /> : <Image
              systemName={row.pinned ? 'pin.fill' : 'rectangle.stack'}
              size={20}
              color={row.pinned ? palette.controlAccent : palette.rowIcon}
            />}
            <VStack spacing={2} alignment="leading">
              <Text modifiers={[font({ size: 17 })]}>{row.label}</Text>
              {row.note === null ? null : (
                <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>
                  {row.note}
                </Text>
              )}
              {row.dimmed ? (
                <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>
                  No live Sessions
                </Text>
              ) : null}
            </VStack>
            <Spacer />
            {row.tags.length === 0 ? null : <TagMarks tags={row.tags} palette={palette} />}
            {row.mark === null ? null : <MarkImage mark={row.mark} palette={palette} />}
            <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
          </HStack>
        </Button>
      );
      return <CardMenu row={row} dormant={row.seed.state === 'dormant'} actions={actions} card={card} />;
    }
    case 'board-session': {
      const dormant = row.card.kind === 'dormant-session';
      const card = (
        <Button
          onPress={() => actions.onOpenBoardSession?.(row)}
          modifiers={[buttonStyle('plain'), accessibilityLabel(`Session ${row.name}`)]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(dormant ? 0.5 : 1)]}>
            {actions.isBusy?.(cardKey(row.card)) ? <ProgressView /> : <Image
              systemName={row.pinned ? 'pin.fill' : 'terminal'}
              size={20}
              color={row.pinned ? palette.controlAccent : palette.rowIcon}
            />}
            <VStack spacing={2} alignment="leading">
              <Text modifiers={[font({ size: 17 })]}>{row.name}</Text>
              {dormant ? (
                <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>Dormant</Text>
              ) : null}
            </VStack>
            <Spacer />
            {row.mark === null ? null : <MarkImage mark={row.mark} palette={palette} />}
            <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
          </HStack>
        </Button>
      );
      const session = row.card.kind === 'live-session' ? { id: row.card.session, name: row.name } : null;
      return <CardMenu row={row} dormant={dormant} actions={actions} card={card} session={session} />;
    }
    case 'bench':
      return (
        <Button
          onPress={() => actions.onToggle('bench')}
          modifiers={[buttonStyle('plain'), accessibilityLabel('Bench')]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
            <Image systemName="tray.2" size={20} color={palette.rowIcon} />
            <Text modifiers={[font({ size: 17 })]}>Bench</Text>
            <Spacer />
            <Image
              systemName={row.opened ? 'chevron.up' : 'chevron.down'}
              size={13}
              color={palette.secondaryLabel}
            />
          </HStack>
        </Button>
      );
    case 'unknown-card':
      return (
        <Text modifiers={[font({ size: 17 }), foregroundColor(palette.secondaryLabel)]}>
          {row.text}
        </Text>
      );
    case 'no-topic':
      return (
        <Button
          onPress={() => actions.onToggle('no-topic')}
          modifiers={[buttonStyle('plain'), accessibilityLabel('No Topic')]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
            <Image systemName="tray" size={20} color={palette.rowIcon} />
            <Text modifiers={[font({ size: 17 })]}>No Topic</Text>
            <Spacer />
            <Text modifiers={[font({ size: 17 }), foregroundColor(palette.secondaryLabel)]}>
              {String(row.count)}
            </Text>
            <Image
              systemName={row.opened ? 'chevron.up' : 'chevron.down'}
              size={13}
              color={palette.secondaryLabel}
            />
          </HStack>
        </Button>
      );
  }
}

/**
 * A card with its long-press menu, in the sections that `cardMenu` lays out.
 * A screen that passes none of the handlers leaves the card with no menu.
 */
function CardMenu({
  row,
  dormant,
  actions,
  card,
  session = null,
}: {
  row: CardRow;
  dormant: boolean;
  actions: RowActions;
  card: ReactElement;
  /** The live Session of a Board Session's card, which its Session Actions name. */
  session?: NamedSession | null;
}) {
  const topic = row.kind === 'topic' ? row : null;
  const sessionItems = session === null || actions.onSessionAction === undefined ? [] : sessionActions({ id: session.id, inTopic: false });
  const sections = cardMenu({
    card: menuCard(row),
    dormant,
    benchLineOffers: actions.onBenchLine === undefined ? [] : actions.benchLineOffers?.(row) ?? [],
    sessionActions: sessionItems,
    handlers: {
      wake: actions.onWake !== undefined,
      actions: actions.onCardAction !== undefined,
      editTopic: actions.onEditTopic !== undefined,
      addSession: actions.onAddSession !== undefined,
      benchLine: actions.onBenchLine !== undefined,
      move: actions.onMove !== undefined,
      settle: actions.onSettle !== undefined,
      forget: actions.onForget !== undefined,
    },
  });
  if (sections.length === 0) return card;
  const item = (entry: CardMenuItem) => {
    const key = entryKey(entry);
    switch (entry.kind) {
      case 'wake': {
        const label = WAKE_LABEL[entry.wake];
        return <MenuButton key={key} label={label} icon={WAKE_ICON[entry.wake]} onPress={() => actions.onWake?.(row, entry.wake)} />;
      }
      case 'action': {
        const label = TOPIC_ACTION_LABEL[entry.action];
        return <MenuButton key={key} label={label} icon={TOPIC_ACTION_ICON[entry.action]} onPress={() => actions.onCardAction?.(row, entry.action)} />;
      }
      case 'edit-topic':
        return <MenuButton key={key} label="Edit Topic…" icon="square.and.pencil" onPress={() => topic && actions.onEditTopic?.(topic)} />;
      case 'add-session':
        return <MenuButton key={key} label="Add a Session…" icon="plus" onPress={() => topic && actions.onAddSession?.(topic)} />;
      case 'session':
        return session === null ? null : <SessionActionButton key={key} action={entry.action} onPress={() => actions.onSessionAction?.(session, entry.action)} />;
      case 'bench-line':
        return <MenuButton key={key} label={BENCH_LINE_LABEL[entry.offer.side]} icon={BENCH_LINE_ICON[entry.offer.side]} onPress={() => actions.onBenchLine?.(row, entry.offer)} />;
      case 'move':
        return <MenuButton key={key} label="Move…" icon="arrow.up.arrow.down" onPress={() => actions.onMove?.(row)} />;
      case 'close': {
        const label = entry.close === 'settle' ? 'Settle…' : 'Forget…';
        return (
          <MenuButton
            key={key}
            label={label}
            icon={TOPIC_ACTION_ICON[entry.close]}
            destructive={entry.close === 'forget'}
            onPress={() => topic && (entry.close === 'settle' ? actions.onSettle?.(topic) : actions.onForget?.(topic))}
          />
        );
      }
    }
  };
  const entryNode = (entry: CardMenuEntry) =>
    entry.kind === 'move-menu' ? (
      <Menu key="move-menu" label="Move" systemImage="arrow.up.arrow.down" modifiers={[accessibilityLabel('Move')]}>
        {entry.items.map(item)}
      </Menu>
    ) : (
      item(entry)
    );
  return (
    <ContextMenu>
      <ContextMenu.Items>
        {sections.map((section, index) => (
          <Section key={index}>{section.map(entryNode)}</Section>
        ))}
      </ContextMenu.Items>
      <ContextMenu.Trigger>{card}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

const WAKE_ICON: Record<Wake, SFSymbol> = { reopen: 'arrow.counterclockwise', 'start-fresh': 'sparkles' };

function entryKey(item: CardMenuItem): string {
  switch (item.kind) {
    case 'wake':
      return item.wake;
    case 'action':
      return item.action;
    case 'session':
      return item.action;
    case 'bench-line':
      return `line-${item.offer.side}`;
    case 'close':
      return item.close;
    default:
      return item.kind;
  }
}

function MenuButton({ label, icon, destructive = false, onPress }: { label: string; icon: SFSymbol; destructive?: boolean; onPress: () => void }) {
  return (
    <Button
      label={label}
      systemImage={icon}
      role={destructive ? 'destructive' : undefined}
      onPress={onPress}
      modifiers={[accessibilityLabel(label)]}
    />
  );
}

/** What a card shows of itself while a card moves. */
interface MoveFace {
  icon: SFSymbol;
  iconColor: string;
  title: string;
  titleColor?: string;
  /** What VoiceOver calls the row when it is not a target, as it does outside a move. */
  name: string;
}

/** The face of each row a move can involve, or null for a row a move leaves as it is. */
function moveFace(row: HostScreenRow, palette: Appearance): MoveFace | null {
  switch (row.kind) {
    case 'topic':
      return {
        icon: row.pinned ? 'pin.fill' : 'rectangle.stack',
        iconColor: row.pinned ? palette.controlAccent : palette.rowIcon,
        title: row.label,
        name: `Topic ${row.label}`,
      };
    case 'board-session':
      return {
        icon: row.pinned ? 'pin.fill' : 'terminal',
        iconColor: row.pinned ? palette.controlAccent : palette.rowIcon,
        title: row.name,
        name: `Session ${row.name}`,
      };
    case 'bench':
      return { icon: 'tray.2', iconColor: palette.rowIcon, title: 'Bench', name: 'Bench' };
    case 'unknown-card':
      return {
        icon: 'questionmark.square.dashed',
        iconColor: palette.secondaryLabel,
        title: row.text,
        titleColor: palette.secondaryLabel,
        name: row.text,
      };
    default:
      return null;
  }
}

function MovingRow({ face, move, palette }: { face: MoveFace; move: MoveRole; palette: Appearance }) {
  const picked = move.kind === 'picked';
  const line = (
    <HStack
      spacing={12}
      modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(move.kind === 'none' ? 0.4 : 1)]}>
      <Image systemName={face.icon} size={20} color={picked ? palette.controlAccent : face.iconColor} />
      <Text
        modifiers={[
          font({ size: 17, weight: picked ? 'semibold' : 'regular' }),
          ...(picked ? [foregroundColor(palette.controlAccent)] : face.titleColor ? [foregroundColor(face.titleColor)] : []),
        ]}>
        {face.title}
      </Text>
      <Spacer />
      {picked ? (
        <Text modifiers={[font({ size: 13 }), foregroundColor(palette.controlAccent)]}>Moving</Text>
      ) : null}
      {move.kind === 'target' ? (
        <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundColor(palette.controlAccent)]}>
          {move.label}
        </Text>
      ) : null}
    </HStack>
  );
  if (move.kind !== 'target') return <HStack modifiers={[accessibilityLabel(face.name)]}>{line}</HStack>;
  return (
    <Button
      onPress={move.onPress}
      modifiers={[
        buttonStyle('plain'),
        accessibilityLabel(`${move.label} ${move.card ?? face.title}`),
      ]}>
      {line}
    </Button>
  );
}

/**
 * A running Session: what it is called, which Topic it is in, and how many
 * Windows it has.
 *
 * The one that is attached says its phase in place of that line. The way to
 * end the Attach is a swipe away rather than in the row: nothing here starts
 * or stops a Connection, and the row itself is navigation.
 */
function SessionRowView({
  row,
  palette,
  attached,
  busy,
  onPress,
  onAction,
}: {
  row: SessionRow;
  palette: Appearance;
  /** The phase of the Attach on this Session, or undefined when it is not. */
  attached?: AttachPhase;
  /** The Session opens from a tap, or a write to the Host for it runs. */
  busy: boolean;
  onPress: () => void;
  onAction?: (session: NamedSession, action: SessionAction) => void;
}) {
  const windows = row.windowCount === undefined ? null : `${row.windowCount} ${row.windowCount === 1 ? 'Window' : 'Windows'}`;
  const about = [row.topicLabel, windows].filter((part) => part !== null).join(' · ');
  const line = (
    <Button
      onPress={onPress}
      modifiers={[buttonStyle('plain'), accessibilityLabel(`Session ${row.name}`)]}>
      <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
        {busy ? <ProgressView /> : <Image
          systemName="terminal"
          size={20}
          color={attached ? palette.controlAccent : palette.rowIcon}
        />}
        <VStack spacing={2} alignment="leading">
          <Text modifiers={[font({ size: 17 })]}>{row.name}</Text>
          {attached ? (
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.controlAccent)]}>
              {phaseLabel(attached)}
            </Text>
          ) : about === '' ? null : (
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>{about}</Text>
          )}
        </VStack>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
      </HStack>
    </Button>
  );
  const { onHost } = row;
  if (onAction === undefined || onHost === undefined) return line;
  return (
    <ContextMenu>
      <ContextMenu.Items>
        {sessionActions(onHost).map((action) => (
          <SessionActionButton key={action} action={action} onPress={() => onAction({ id: onHost.id, name: row.name }, action)} />
        ))}
      </ContextMenu.Items>
      <ContextMenu.Trigger>{line}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

function SessionActionButton({ action, onPress }: { action: SessionAction; onPress: () => void }) {
  const { label, icon, destructive } = MENU_ITEM[action];
  return (
    <Button
      label={label}
      systemImage={icon}
      role={destructive ? 'destructive' : undefined}
      onPress={onPress}
      modifiers={[accessibilityLabel(label)]}
    />
  );
}

/** While it runs, the reason above stays, a spinner says so, and a second tap does nothing. */
function TryAgain({ onPress, running, palette }: { onPress: () => void; running: boolean; palette: Appearance }) {
  const label = actionLabel('try-again');
  return running ? (
    <HStack spacing={10}>
      <ProgressView />
      <Text modifiers={[font({ size: 15 }), foregroundColor(palette.secondaryLabel)]}>{TRYING_AGAIN}</Text>
      <Spacer />
      <Button label={label} onPress={onPress} modifiers={[buttonStyle('plain'), font({ size: 15 }), disabled(true), accessibilityLabel(`${label}, in progress`)]} />
    </HStack>
  ) : (
    <Button label={label} onPress={onPress} modifiers={[buttonStyle('plain'), font({ size: 15 }), accessibilityLabel(label)]} />
  );
}
