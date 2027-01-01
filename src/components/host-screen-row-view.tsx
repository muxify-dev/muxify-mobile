import { PlatformColor, type ColorValue } from 'react-native';
import { Background, Button, ContextMenu, HStack, Image, ProgressView, Section, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityHidden,
  background,
  accessibilityLabel,
  accessibilityValue,
  font,
  foregroundColor,
  frame,
  lineLimit,
  opacity,
} from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { systemClock, type Timer } from '@/lib/clock';

import { RowSurface } from '@/components/home-list-parts';
import { useRowButtonStyle } from '@/components/row-press';
import { TAPPABLE_ROW } from '@/components/tappable-row';
import { lastOpenedLabel } from '@/domain/last-opened';
import { onHostLabel, type HostNaming } from '@/domain/host-mark';
import { statusSpoken, statusWords, type HostStatus } from '@/domain/host-status';
import { MarkImage } from '@/components/topic-marks';
import type { ScreenNotice } from '@/domain/screen-notice';
import type { Appearance } from '@/constants/app-theme';
import { menuCard, type BoardSessionRow, type CardRow, type HostScreenRow, type OpenableRow, type SessionRow } from '@/domain/host-screen';
import { cardKey } from '@/topics/board-card';
import type { Mark } from '@/topics/environment';
import { cardMenu, type CardMenuItem } from '@/topics/card-menu';
import { TOPIC_ACTION_ICON, TOPIC_ACTION_LABEL, type CardAction } from '@/topics/topic-action';
import { CARD_SESSION_ACTIONS, MENU_ITEM, sessionActionGroups, type NamedSession, type SessionAction } from '@/topics/session-action';
import { WAKE_ICON, WAKE_LABEL, type Wake } from '@/topics/wake-topic';

/**
 * One frame for the icon of every row, so a one-line row has one height
 * whatever its symbol measures: the Bench's tray.2 is 26 pt high and No
 * Topic's tray 20.
 */
const ROW_ICON = [frame({ width: 24, height: 24 })];

/**
 * The room of a row's mark, kept whether or not the row has one: a mark that
 * comes or goes then never changes the width of the label beside it, so the
 * label does not wrap differently and no row changes its height (ADR 0081).
 */
/**
 * The Host's name at the end of a card's line, in the footnote text style and the secondary
 * label colour, before the Agent mark slot (ADR 0111). Nothing while one Host is shown. VoiceOver skips it: the row's label already says ", on {Host}".
 */
function HostName({ host, palette, opening }: { opening?: boolean; host: HostNaming | undefined; palette: Appearance }) {
  if (opening) return <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(PlatformColor('systemOrange')), lineLimit(1)]}>Opening…</Text>;
  if (host === undefined) return null;
  return <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel), lineLimit(1), accessibilityHidden(true)]}>{host.name}</Text>;
}

function IconSlot({ busy, symbol, color }: { busy: boolean; symbol: SFSymbol; color: ColorValue }) {
  if (busy) return <ProgressView modifiers={ROW_ICON} />;
  return <Image systemName={symbol} size={20} modifiers={ROW_ICON} color={color} />;
}

/** VoiceOver says whether a row that opens and closes is open, as it does for a disclosure row. */
const openState = (opened: boolean) => accessibilityValue(opened ? 'Expanded' : 'Collapsed');
/** The state of the row's Host as VoiceOver's value of the row: its label stays as it is. */
const spokenState = (status: HostStatus | undefined, opening?: boolean) => opening
  ? [accessibilityValue('Opening…')]
  : (status === undefined ? [] : [accessibilityValue(statusSpoken(status))]);

function MarkSlot({ mark, palette }: { mark: Mark | null; palette: Appearance }) {
  return <ZStack modifiers={ROW_ICON}>{mark === null ? null : <MarkImage mark={mark} palette={palette} />}</ZStack>;
}

export type TopicRow = Extract<HostScreenRow, { kind: 'topic' }>;

/**
 * The Attach on a Session row: only the way to end it from the row's menu. The
 * row shows nothing else of it, because a tap on any row already goes to the
 * right place, and the Terminal Screen says how the Connection is.
 */
export interface AttachedSession {
  onDisconnect: () => void;
}

/** What a tap on a row does is the screen's to say; the row only draws. */
export interface RowActions {
  eventFor?: (row: HostScreenRow) => ScreenNotice | undefined;
  opening?: { topic?: string; session?: string };
  onOpenSession: (name: string) => void;
  onOpenTopic: (row: TopicRow) => void;
  /** Opens a Board Session's card. A screen that does not pass it leaves the card untappable. */
  onOpenBoardSession?: (row: BoardSessionRow) => void;
  /** Whether a card by its `cardKey`, or a Session row by its id, waits on something: its Session opening, or a write to the Host. */
  isBusy?: (id: string) => boolean;
  waitingTopic?: string;
  /** Whether the Session of this name is opening from a tap on its row. */
  isOpening?: (name: string) => boolean;
  /** Wakes a Dormant card from its long-press menu. A screen that does not pass it gives a Dormant card no wake items. */
  onWake?: (row: CardRow, wake: Wake) => void;
  /** Sends one order of the long-press menu. A screen that does not pass it gives the card no order items. */
  onCardAction?: (row: CardRow, action: CardAction) => void;
  /** Starts a move of the card from its long-press menu. A screen that does not pass it gives the card no Move… item. */
  onMove?: (row: CardRow) => void;
  /** Opens Edit Topic from the Topic card's long-press menu. A screen that does not pass it gives the card no Edit Topic… item. */
  onEditTopic?: (row: TopicRow) => void;
  /** Opens Add a Session from the Topic card's long-press menu. A screen that does not pass it gives the card no Add a Session… item. */
  onAddSession?: (row: TopicRow) => void;
  /** Opens New Window in… from the Topic card's long-press menu, on a Host that declares `topic-windows`. It takes the place of Add a Session…. */
  onNewWindowIn?: (row: TopicRow) => void;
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
  /** Tries the row's Host again, from the state section of its long-press menu (ADR 0087). A screen that does not pass it gives a Host's state no Try again. */
  onRetry?: () => void;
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

// The Event goes away as soon as the user retries. The row stays until the Host answers.
function useRowRetry(busy: boolean) {
  const [stage, setStage] = useState<'minimum' | 'pending' | 'slow' | null>(null);
  const minimum = useRef<Timer | null>(null);
  const slow = useRef<Timer | null>(null);
  useEffect(() => () => {
    systemClock.cancel(minimum.current);
    systemClock.cancel(slow.current);
  }, []);
  const trying = stage === 'minimum' || (busy && stage !== null);
  if (!trying && stage !== null) setStage(null);
  function start(send: () => void) {
    if (busy || minimum.current !== null) return;
    setStage('minimum');
    minimum.current = systemClock.after(1000, () => {
      minimum.current = null;
      setStage('pending');
    });
    systemClock.cancel(slow.current);
    slow.current = systemClock.after(8000, () => setStage((current) => current && 'slow'));
    send();
  }
  return { start, text: trying ? stage === 'slow' ? 'Still trying…' : 'Trying again…' : null };
}

/** Words over the end of a card: the card's own surface behind them hides what they cover. */
function OverCard({ palette, marked, children }: { palette: Appearance; marked: boolean; children: ReactElement }) {
  return (
    <Background>
      {children}
      <Background.Content>
        <RowSurface palette={palette} marked={marked} />
      </Background.Content>
    </Background>
  );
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
  host,
  status,
  marked = false,
}: {
  row: HostScreenRow;
  palette: Appearance;
  /** The Attach on this Session, or undefined when it is not. */
  attached?: AttachedSession;
  actions: RowActions;
  /** Set while the user moves a card. */
  move?: MoveRole;
  /** The card's Host, set only while more than one Host is on: the row's accessibility label and its menu name it, and the row draws the name unless the Host is the first (ADR 0086). */
  host?: HostNaming;
  /** What the row's Host shows while it is not live, for the glyph in the icon slot and the state section of the menu (ADR 0087). */
  status?: HostStatus;
  /** The Last Opened: VoiceOver says it, and words drawn over the card are on its tint (ADR 0115). */
  marked?: boolean;
}) {
  const hostName = host?.name;
  const pressStyle = useRowButtonStyle();
  const busy = row.kind === 'session'
    ? (row.onHost !== undefined && actions.isBusy?.(row.onHost.id) === true) || actions.isOpening?.(row.name) === true
    : row.kind === 'topic' || row.kind === 'board-session'
      ? actions.isBusy?.(row.kind === 'topic' ? row.id : cardKey(row.card)) === true : false;
  const retry = useRowRetry(busy);
  if (move !== undefined) {
    const face = moveFace(row, palette, hostName);
    if (face !== null) return <MovingRow face={face} move={move} palette={palette} />;
  }
  const event = actions.eventFor?.(row);
  function withAnswer(face: ReactElement) {
    if (retry.text) return (
      <ZStack alignment="trailing">
        {face}
        <OverCard palette={palette} marked={marked}>
          <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(PlatformColor('systemOrange')), lineLimit(1)]}>{retry.text}</Text>
        </OverCard>
      </ZStack>
    );
    if (event?.kind !== 'event') return face;
    const action = event.close.actions[0];
    const press = action?.id === 'try-again' ? () => { if (!action.disabled) retry.start(action.onPress); }
      : action?.onPress ?? (event.close.by === 'x' ? event.close.onClose : undefined);
    const label = action ? `${event.title} · ${action.label}` : event.title;
    return (
      <ZStack alignment="trailing">
        {face}
        <OverCard palette={palette} marked={marked}>
          <Button onPress={press} modifiers={[pressStyle, accessibilityLabel(label)]}>
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.destructive), lineLimit(1)]}>
              {label}
            </Text>
          </Button>
        </OverCard>
      </ZStack>
    );
  }
  switch (row.kind) {
    case 'session':
      return withAnswer(
        <SessionRowView
          row={row}
          palette={palette}
          attached={attached}
          opening={!actions.opening?.topic && actions.opening?.session === row.name}
          busy={busy}
          onPress={() => actions.onOpenSession(row.name)}
          onAction={actions.onSessionAction}
          host={host}
          status={status}
          onRetry={actions.onRetry}
          marked={marked}
        />
      );
    case 'note':
      return (
        <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundColor(palette.secondaryLabel)]}>
          {row.text}
        </Text>
      );
    case 'topic': {
      const waiting = actions.waitingTopic === row.id;
      const card = (
        <Button
          onPress={() => actions.onOpenTopic(row)}
          modifiers={[pressStyle, accessibilityLabel(lastOpenedLabel(onHostLabel(`Topic ${row.label}`, hostName), marked)), ...(waiting ? [accessibilityValue('Waiting for link · Cancel')] : spokenState(status, actions.opening?.topic === row.id))]}>
          <HStack
            spacing={12}
            modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(row.dimmed ? 0.5 : 1)]}>
            <IconSlot
              busy={busy}
              symbol={row.pinned ? 'pin.fill' : 'rectangle.stack'}
              color={row.pinned ? palette.controlAccent : palette.rowIcon}
            />
            <VStack spacing={2} alignment="leading">
              {waiting ? (
                <HStack spacing={4}>
                  <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1)]}>{row.label}</Text>
                  <Text modifiers={[font({ textStyle: 'caption2' }), lineLimit(1), foregroundColor('#5c3200'), background('#ffd9a0')]}>
                    Waiting for link · Cancel
                  </Text>
                </HStack>
              ) : <Text modifiers={[font({ textStyle: 'body' })]}>{row.label}</Text>}
              {row.note === null ? null : (
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>
                  {row.note}
                </Text>
              )}
              {row.dimmed ? (
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>
                  No live Sessions
                </Text>
              ) : null}
            </VStack>
            <Spacer />
            <HostName host={host} palette={palette} opening={actions.opening?.topic === row.id} />
            <MarkSlot mark={row.mark} palette={palette} />
            <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
          </HStack>
        </Button>
      );
      return withAnswer(<CardMenu row={row} dormant={row.seed.state === 'dormant'} actions={actions} card={card} hostName={hostName} status={status} />);
    }
    case 'board-session': {
      const dormant = row.card.kind === 'dormant-session';
      const card = (
        <Button
          onPress={() => actions.onOpenBoardSession?.(row)}
          modifiers={[pressStyle, accessibilityLabel(lastOpenedLabel(onHostLabel(`Session ${row.name}`, hostName), marked)), ...spokenState(status, !actions.opening?.topic && actions.opening?.session === row.name)]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(dormant ? 0.5 : 1)]}>
            <IconSlot
              busy={busy}
              symbol={row.pinned ? 'pin.fill' : 'terminal'}
              color={row.pinned ? palette.controlAccent : palette.rowIcon}
            />
            <VStack spacing={2} alignment="leading">
              <Text modifiers={[font({ textStyle: 'body' })]}>{row.name}</Text>
              {dormant ? (
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>Dormant</Text>
              ) : null}
            </VStack>
            <Spacer />
            <HostName host={host} palette={palette} opening={!actions.opening?.topic && actions.opening?.session === row.name} />
            <MarkSlot mark={row.mark} palette={palette} />
            <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
          </HStack>
        </Button>
      );
      const session = row.card.kind === 'live-session' ? { id: row.card.session, name: row.name } : null;
      return withAnswer(<CardMenu row={row} dormant={dormant} actions={actions} card={card} session={session} hostName={hostName} status={status} />);
    }
    case 'bench':
      return (
        <Button
          onPress={() => actions.onToggle('bench')}
          modifiers={[pressStyle, accessibilityLabel(lastOpenedLabel('Bench', marked)), openState(row.opened)]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
            <Image systemName="tray.2" size={20} modifiers={ROW_ICON} color={palette.rowIcon} />
            <Text modifiers={[font({ textStyle: 'body' })]}>Bench</Text>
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
        <Text modifiers={[font({ textStyle: 'body' }), foregroundColor(palette.secondaryLabel)]}>
          {row.text}
        </Text>
      );
    case 'no-topic':
      return (
        <Button
          onPress={() => actions.onToggle('no-topic')}
          modifiers={[pressStyle, accessibilityLabel(lastOpenedLabel('No Topic', marked)), openState(row.opened)]}>
          <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
            <Image systemName="tray" size={20} modifiers={ROW_ICON} color={palette.rowIcon} />
            <Text modifiers={[font({ textStyle: 'body' })]}>No Topic</Text>
            <Spacer />
            <Text modifiers={[font({ textStyle: 'body' }), foregroundColor(palette.secondaryLabel)]}>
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
  hostName,
  status,
}: {
  row: CardRow;
  dormant: boolean;
  actions: RowActions;
  card: ReactElement;
  /** The live Session of a Board Session's card, which its Session Actions name. */
  session?: NamedSession | null;
  hostName?: string;
  status?: HostStatus;
}) {
  const topic = row.kind === 'topic' ? row : null;
  const sessionItems = session === null || actions.onSessionAction === undefined ? [] : [...CARD_SESSION_ACTIONS];
  const sections = cardMenu({
    card: menuCard(row),
    place: 'card',
    dormant,
    sessionActions: sessionItems,
    handlers: {
      wake: actions.onWake !== undefined,
      actions: actions.onCardAction !== undefined,
      editTopic: actions.onEditTopic !== undefined,
      addSession: actions.onAddSession !== undefined,
      newWindowIn: actions.onNewWindowIn !== undefined,
      move: actions.onMove !== undefined,
      settle: actions.onSettle !== undefined,
      forget: actions.onForget !== undefined,
    },
  });
  const retry = status?.tryAgain === true ? actions.onRetry : undefined;
  if (sections.length === 0 && retry === undefined) return card;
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
      case 'new-window-in':
        return <MenuButton key={key} label="New Window in…" icon="plus.rectangle.on.folder" onPress={() => topic && actions.onNewWindowIn?.(topic)} />;
      case 'session':
        return session === null ? null : <SessionActionButton key={key} action={entry.action} onPress={() => actions.onSessionAction?.(session, entry.action)} />;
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
  return (
    <ContextMenu>
      <ContextMenu.Items>
        {retry === undefined || status === undefined ? null : (
          <Section title={statusWords(status)}>
            <Button label="Try again" systemImage="arrow.clockwise" onPress={retry} modifiers={[accessibilityLabel(`Try ${status.name} again`)]} />
          </Section>
        )}
        {sections.map((section, index) => (
          <Section key={index} title={index === 0 && retry === undefined ? hostName : undefined}>{section.map(item)}</Section>
        ))}
      </ContextMenu.Items>
      <ContextMenu.Trigger>{card}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

function entryKey(item: CardMenuItem): string {
  switch (item.kind) {
    case 'wake':
      return item.wake;
    case 'action':
      return item.action;
    case 'session':
      return item.action;
    case 'close':
      return item.close;
    default:
      return item.kind;
  }
}

/** One item of a menu: a labelled Button, as the card menus and the Host's ⋯ menu list them. */
export function MenuButton({ label, icon, destructive = false, onPress }: { label: string; icon: SFSymbol; destructive?: boolean; onPress: () => void }) {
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
  iconColor: ColorValue;
  title: string;
  titleColor?: ColorValue;
  /** What VoiceOver calls the row when it is not a target, as it does outside a move. */
  name: string;
}

/** The face of each row a move can involve, or null for a row a move leaves as it is. */
function moveFace(row: HostScreenRow, palette: Appearance, hostName: string | undefined): MoveFace | null {
  switch (row.kind) {
    case 'topic':
      return {
        icon: row.pinned ? 'pin.fill' : 'rectangle.stack',
        iconColor: row.pinned ? palette.controlAccent : palette.rowIcon,
        title: row.label,
        name: onHostLabel(`Topic ${row.label}`, hostName),
      };
    case 'board-session':
      return {
        icon: row.pinned ? 'pin.fill' : 'terminal',
        iconColor: row.pinned ? palette.controlAccent : palette.rowIcon,
        title: row.name,
        name: onHostLabel(`Session ${row.name}`, hostName),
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
  const pressStyle = useRowButtonStyle();
  const picked = move.kind === 'picked';
  const line = (
    <HStack
      spacing={12}
      modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW, opacity(move.kind === 'none' ? 0.4 : 1)]}>
      <Image systemName={face.icon} size={20} modifiers={ROW_ICON} color={picked ? palette.controlAccent : face.iconColor} />
      <Text
        modifiers={[
          font({ textStyle: 'body', weight: picked ? 'semibold' : 'regular' }),
          ...(picked ? [foregroundColor(palette.controlAccent)] : face.titleColor ? [foregroundColor(face.titleColor)] : []),
        ]}>
        {face.title}
      </Text>
      <Spacer />
      {picked ? (
        <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.controlAccent)]}>Moving</Text>
      ) : null}
      {move.kind === 'target' ? (
        <Text modifiers={[font({ textStyle: 'subheadline', weight: 'semibold' }), foregroundColor(palette.controlAccent)]}>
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
        pressStyle,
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
 * The one that is attached looks the same. The way to end the Attach is a
 * swipe or the row's menu rather than in the row: nothing here starts or
 * stops a Connection, and the row itself is navigation.
 */
function SessionRowView({
  opening,
  row,
  palette,
  attached,
  busy,
  onPress,
  onAction,
  host,
  status,
  onRetry,
  marked,
}: {
  opening?: boolean;
  row: SessionRow;
  palette: Appearance;
  /** The Attach on this Session, or undefined when it is not. */
  attached?: AttachedSession;
  /** The Session opens from a tap, or a write to the Host for it runs. */
  busy: boolean;
  onPress: () => void;
  onAction?: (session: NamedSession, action: SessionAction) => void;
  host?: HostNaming;
  status?: HostStatus;
  onRetry?: () => void;
  marked: boolean;
}) {
  const hostName = host?.name;
  const pressStyle = useRowButtonStyle();
  const windows = row.windowCount === undefined ? null : `${row.windowCount} ${row.windowCount === 1 ? 'Window' : 'Windows'}`;
  const about = [row.hostName, row.topicLabel, windows].filter((part) => part !== null).join(' · ');
  const line = (
    <Button
      onPress={onPress}
      modifiers={[pressStyle, accessibilityLabel(lastOpenedLabel(onHostLabel(`Session ${row.name}`, hostName), marked)), ...spokenState(status, opening)]}>
      <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
        <IconSlot busy={busy} symbol="terminal" color={palette.rowIcon} />
        <VStack spacing={2} alignment="leading">
          <Text modifiers={[font({ textStyle: 'body' })]}>{row.name}</Text>
          {about === '' ? null : (
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>{about}</Text>
          )}
        </VStack>
        <Spacer />
        <HostName host={host} palette={palette} opening={opening} />
        <Image systemName="chevron.right" size={13} color={palette.secondaryLabel} />
      </HStack>
    </Button>
  );
  const { onHost } = row;
  const groups = onAction === undefined || onHost === undefined ? [] : sessionActionGroups(onHost);
  const retry = status?.tryAgain === true ? onRetry : undefined;
  if (attached === undefined && groups.length === 0 && retry === undefined) return line;
  return (
    <ContextMenu>
      <ContextMenu.Items>
        {retry === undefined || status === undefined ? null : (
          <Section title={statusWords(status)}>
            <Button label="Try again" systemImage="arrow.clockwise" onPress={retry} modifiers={[accessibilityLabel(`Try ${status.name} again`)]} />
          </Section>
        )}
        {onAction === undefined || onHost === undefined ? null : groups.map((group, index) => (
          <Section key={index} title={index === 0 && retry === undefined ? hostName : undefined}>
            {group.map((action) => (
              <SessionActionButton key={action} action={action} onPress={() => onAction({ id: onHost.id, name: row.name }, action)} />
            ))}
          </Section>
        ))}
        {attached === undefined ? null : (
          <Section title={groups.length === 0 && retry === undefined ? hostName : undefined}>
            <Button
              label="Disconnect"
              systemImage="bolt.slash"
              role="destructive"
              onPress={attached.onDisconnect}
              modifiers={[accessibilityLabel(`Disconnect ${row.name}`)]}
            />
          </Section>
        )}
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
