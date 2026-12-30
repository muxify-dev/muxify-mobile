import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';

import {
  BottomSheet,
  Button,
  ContextMenu,
  Group,
  Host,
  HStack,
  Image,
  List,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  useNativeState,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  accessibilityValue,
  background,
  buttonStyle,
  cornerRadius,
  disabled,
  environment,
  font,
  foregroundColor,
  frame,
  id,
  lineLimit,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listStyle,
  opacity,
  padding,
  pickerStyle,
  scrollContentBackground,
  scrollPosition,
  tag,
  tint,
  onGeometryChange,
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers';
import { StyleSheet, useWindowDimensions, type ColorValue } from 'react-native';

import type { InlineNotice } from '@/domain/inline-notice';
import type { ScreenNotice } from '@/domain/screen-notice';

import type { Appearance, SheetPalette } from '@/constants/app-theme';
import { titleWindows, type TitleRow, type TitleWindowRow } from '@/domain/title-rows';
import { canClose, ON_PHONE, tabDetail, type TabRow } from '@/domain/window-pages';
import { HostScreenRowView, rowKey, type TopicRow } from './host-screen-row-view';
import type { HostScreenSection } from '@/domain/host-screen';
import { SessionPreviews, type PreviewCard } from './picker-sheet';
import { DENSE_ROW_TEXT, TAPPABLE_ROW } from './tappable-row';
import type { TopicDetail } from '@/topics/topic-detail';
import { CHOOSER_LIST_NAMES, type ChooserList, type ChooserLists } from '@/settings/settings';
import { useSettings } from '@/settings/settings-context';
import { MENU_ITEM, WINDOW_ACTIONS, type WindowAction } from '@/topics/session-action';

import { SheetHeader, SheetNote } from './sheet-chrome';
import { MarkImage } from './topic-marks';
import { GRID_GAP, HEADER_TO_CONTENT, SHEET_PADDING } from './sheet-layout';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

/**
 * What a tap on a row asks for: a Session by name, or null for the attached
 * one, and one of its Windows when a Window row was tapped.
 */
export interface TitlePick {
  session: string | null;
  window: string | null;
}

export interface TitleSheetProps {
  /** Under the sheet's title. Undefined while one Host is shown (ADR 0111). */
  hostName?: string;
  isPresented: boolean;
  /** Where the Windows list starts when the sheet opens: at its top, or at its Tabs (ADR 0079). */
  startAt?: 'tabs';
  lists: ChooserLists;
  onDismiss: () => void;
  rows: TitleRow[];
  topic?: TopicDetail | null;
  /** A Topic read in flight with nothing read before it. */
  loading: boolean;
  /** What the sheet's own layer says: a failed read or pick, the Topics' wait or refusal (ADR 0060). The lists say no "No Sessions" while it has one. */
  notices: readonly ScreenNotice[];
  status?: InlineNotice | null;
  /** `onAction` is an item of a Session card's long-press menu, which `PreviewCard.menu` holds. */
  sessions: { cards: PreviewCard[]; loading: boolean; onSelect: (id: string) => void; onAction?: (id: string, action: string) => void };
  topics?: SheetTopics;
  dimSessions?: boolean;
  dimTab?: (row: TabRow) => boolean;
  onPick: (pick: TitlePick) => void;
  /** An Action of a Window row's long-press menu. Undefined while the Host Server offers none, as in Sessions only. */
  onWindowAction?: (row: TitleWindowRow, action: WindowAction) => void;
  /** Whether a pick of this row, or a Window Action on it, runs now: the row shows a spinner. `session` is null for the Session on screen. */
  isRowBusy?: (pick: TitlePick) => boolean;
  /** The Tabs of the Window on screen, and those of the others that are loaded on the phone: see sheetTabs. */
  tabs: readonly TabRow[];
  closed?: { rows: readonly TabRow[]; before: readonly TabRow[]; title: string; undo: () => void };
  onOpenTab: (row: TabRow) => void;
  /** Closes the Tabs on every client, in one step. */
  onCloseTabs: (rows: readonly TabRow[]) => void;
  /** Says that changes of the Tabs wait for the Host; null when none does. */
  waiting: string | null;
}

export interface SheetTopics {
  dimmed?: boolean;
  sections: HostScreenSection[];
  palette: Appearance;
  onOpenTopic: (row: TopicRow) => void;
  /** The Topics' wait and refusal, which the layer shows while the Topics tab is open. */
  notices: readonly ScreenNotice[];
  /** Whether a Topic card, by its `cardKey`, opens now. */
  isBusy?: (id: string) => boolean;
  waitingTopic?: string;
}

/** The sheet's own lines in the App Log: when it is asked to show or close, and when UIKit's dismissal ends (#262). */
const say = speakingAs(deviceLog(), 'screen');

const ROW_HEIGHT = 44;
const PAGE_ROW_HEIGHT = 56;
const TABS_ID = 'tabs';

export function TitleSheet({
  hostName,
  isPresented,
  startAt,
  lists,
  onDismiss,
  rows,
  topic,
  loading,
  notices,
  status,
  sessions,
  topics,
  dimSessions,
  dimTab,
  onPick,
  onWindowAction,
  isRowBusy = () => false,
  tabs,
  closed,
  onOpenTab,
  onCloseTabs,
  waiting,
}: TitleSheetProps) {
  const { appearance, palette: chrome, sheetPalette: palette } = useSettings();
  const screen = useWindowDimensions();
  const [selected, setSelectedTab] = useState<ChooserList>(lists[0]);
  const selectedTab = isPresented && lists.includes(selected) ? selected : lists[0];
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  /** The keys of the Tabs that Select has checked; null while the user selects none. */
  const [checked, setChecked] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => { setSelectedTab(lists[0]); setChecked(null); }, [isPresented, lists]);
  // The native List scrolls to the view whose `id` this state names; null leaves it at its top.
  const scrolledTo = useNativeState<string | null>(null);
  const startsAtTabs = isPresented && startAt === 'tabs' && selectedTab === 'windows' && tabs.length > 0;
  useEffect(() => { scrolledTo.set(startsAtTabs ? TABS_ID : null); }, [scrolledTo, startsAtTabs]);
  /**
   * Whether the user pulled the sheet up to the large detent. It goes back as
   * the selection, so a render during the close does not move the sheet to
   * the other detent while UIKit dismisses it: that left the dismissal
   * unfinished, and Back did nothing after it (#262). It resets only when the
   * dismissal has ended, so the next open starts at the low detent.
   */
  const [large, setLarge] = useState(false);
  const wasPresented = useRef(isPresented);
  useEffect(() => {
    if (wasPresented.current === isPresented) return;
    wasPresented.current = isPresented;
    say(isPresented ? 'Title Sheet asked to show' : 'Title Sheet asked to close');
  }, [isPresented]);
  const closable = tabs.filter(canClose);
  // Another client can close the last Tab during a Select, and then there is nothing to select.
  const selecting = checked !== null && closable.length > 0 && selectedTab === 'windows';
  const chosen = selecting ? closable.filter((row) => checked.has(row.key)) : [];
  const check = (row: TabRow) => setChecked((now) => {
    const next = new Set(now);
    if (!next.delete(row.key)) next.add(row.key);
    return next;
  });
  const height = screen.height * 0.65;
  const failed = status != null || notices.length > 0;
  const windows = titleWindows(rows);
  const messages = selectedTab === 'topics' && topics ? [...notices, ...topics.notices] : notices;
  const message = messages[0];
  const action = message?.kind === 'event' ? message.close.actions[0]
    : message?.kind === 'note' ? undefined : message?.actions?.[0];
  const dismiss = message?.kind === 'event' && message.close.by === 'x' ? message.close.onClose : undefined;
  const answer = status ? {
    text: status.text,
    busy: status.kind === 'busy',
    onPress: status.kind === 'problem' ? status.more.actions[0]?.onPress : undefined,
  } : message && {
    text: message.kind === 'blocker' && message.retrying ? 'Trying again…'
      : action ? `${message.title} · ${action.label}` : message.title,
    onPress: message.kind === 'blocker' && message.retrying ? undefined : action?.onPress ?? dismiss,
    busy: message.kind === 'wait' || (message.kind === 'blocker' && message.retrying === true),
  };
  // The title stays centred. The answer fits between its right edge and the sheet margin.
  const answerWidth = Math.max(0, (measuredWidth ?? screen.width) / 2 - SHEET_PADDING - 40);
  const display = [...tabs];
  const removed = new Set<string>();
  if (closed) {
    for (const [index, row] of closed.before.entries()) {
      if (!closed.rows.some((item) => item.key === row.key) || tabs.some((item) => item.key === row.key)) continue;
      display.splice(index, 0, row);
      removed.add(row.key);
    }
  }

  return (
    <Host matchContents style={styles.host}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(presented) => {
          if (!presented) onDismiss();
        }}
        onDismiss={() => {
          say('Title Sheet dismissal ended');
          setLarge(false);
        }}>
        <Group
          modifiers={[
            presentationDetents([{ height }, 'large'], {
              selection: large ? 'large' : { height },
              onSelectionChange: (detent) => {
                say(`Title Sheet detent ${detent === 'large' ? 'large' : 'height'}`);
                setLarge(detent === 'large');
              },
            }),
            presentationDragIndicator('hidden'),
            environment('colorScheme', appearance),
            presentationBackground(palette.sheet),
          ]}>
          <VStack
            spacing={0}
            modifiers={[
              padding({ all: SHEET_PADDING }),
              frame({ minWidth: 0, maxWidth: Infinity }),
              onGeometryChange(({ width }) => { if (width > 0) setMeasuredWidth(width); }),
            ]}>
            <SheetHeader title="Choose" detail={hostName} answer={answer && { ...answer, width: answerWidth }} onDismiss={onDismiss} />

            <VStack modifiers={[DENSE_ROW_TEXT, frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
              <SheetLists>
                {lists.length > 1 ? <Picker
                  selection={selectedTab}
                  onSelectionChange={(list) => { setSelectedTab(list); setChecked(null); }}
                  modifiers={[pickerStyle('segmented'), accessibilityLabel('Terminal chooser'), padding({ bottom: 12 })]}>
                  {lists.map((list) => <Text key={list} modifiers={[tag(list)]}>{CHOOSER_LIST_NAMES[list]}</Text>)}
                </Picker> : null}

                {selectedTab === 'sessions' && <>
                  {sessions.loading && sessions.cards.length === 0 ? <SheetNote palette={palette}>Reading…</SheetNote> : null}
                  {!sessions.loading && sessions.cards.length === 0 && !failed ? <SheetNote palette={palette}>No Sessions</SheetNote> : null}
                  {sessions.cards.length > 0 ? (
                    <List modifiers={SHEET_LIST}>
                      <Section modifiers={[...CARD_ROWS(palette), opacity(dimSessions ? 0.5 : 1)]}>
                        <SessionPreviews
                          cards={sessions.cards}
                          width={measuredWidth ?? screen.width}
                          onSelect={sessions.onSelect}
                          onAction={sessions.onAction}
                        />
                      </Section>
                    </List>
                  ) : null}
                </>}
                {selectedTab === 'topics' && <>
                  {topics && topics.sections.length === 0 && topics.notices.length === 0 && !failed ? <SheetNote palette={palette}>No Topics</SheetNote> : null}
                  {topics && topics.sections.length > 0 ? (
                    <List modifiers={SHEET_LIST}>
                      {topics.sections.map((section) => (
                        <Section
                          key={section.id}
                          header={section.title ? <GroupHeader palette={palette}>{section.title}</GroupHeader> : undefined}
                          modifiers={LIST_ROWS(palette)}>
                          {section.rows.map((row, index) => <HStack key={rowKey(row, index)} modifiers={[frame({ minHeight: 56 }), opacity(topics.dimmed ? 0.5 : 1)]}>
                            <HostScreenRowView row={row} palette={topics.palette} actions={{
                              isBusy: topics.isBusy,
                              waitingTopic: topics.waitingTopic,
                              onOpenTopic: topics.onOpenTopic,
                              onOpenSession: () => {},
                              onToggle: () => {},
                            }} />
                          </HStack>)}
                        </Section>
                      ))}
                    </List>
                  ) : null}
                </>}
                {selectedTab === 'windows' && <>
                  {loading && rows.length === 0 ? (
                    <SheetNote palette={palette}>Reading…</SheetNote>
                  ) : null}
                  {!loading && rows.length === 0 && !failed ? (
                    <SheetNote palette={palette}>No Windows</SheetNote>
                  ) : null}

                  {topic || rows.length > 0 || display.length > 0 ? (
                    <List modifiers={[...SHEET_LIST, scrollPosition(scrolledTo, { anchor: 'top' })]}>
                      <Section modifiers={LIST_ROWS(palette)}>
                        {topic ? <VStack spacing={6} alignment="leading" modifiers={[padding({ vertical: 12 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                          <Text modifiers={[font({ textStyle: 'title3', weight: 'semibold' }), foregroundColor(palette.primary)]}>{topic.label}</Text>
                          {topic.note ? <Text modifiers={[foregroundColor(palette.secondary), accessibilityLabel(`Note ${topic.note}`)]}>{topic.note}</Text> : null}
                        </VStack> : null}
                        {rows.map((row) =>
                          row.kind === 'window' ? (
                            <WindowRow
                              key={row.session === undefined ? row.id : `${row.session}:${row.id}`}
                              row={row}
                              dimmed={dimSessions}
                              palette={palette}
                              chrome={chrome}
                              busy={isRowBusy({ session: row.session ?? null, window: row.id })}
                              onPress={() => onPick({ session: row.session ?? null, window: row.id })}
                              onAction={onWindowAction}
                            />
                          ) : (
                            <Fragment key={row.name}>
                              <Button
                                onPress={() => onPick({ session: row.name, window: null })}
                                modifiers={[accessibilityLabel(`Session ${row.name}`), opacity(dimSessions ? 0.5 : 1)]}>
                                <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity, minHeight: ROW_HEIGHT }), TAPPABLE_ROW]}>
                                  {isRowBusy({ session: row.name, window: null }) ? <ProgressView /> : <Image
                                    systemName="terminal"
                                    size={17}
                                    color={row.current ? palette.accent : palette.secondary}
                                  />}
                                  <Text
                                    modifiers={[
                                      font({ textStyle: 'headline' }),
                                      foregroundColor(row.current ? palette.accent : palette.primary),
                                    ]}>
                                    {row.name}
                                  </Text>
                                  <Spacer />
                                </HStack>
                              </Button>
                              {row.windows.map((window) => (
                                <WindowRow
                                  key={window.id}
                                  row={window}
                                  dimmed={dimSessions}
                                  palette={palette}
                                  chrome={chrome}
                                  indented
                                  busy={isRowBusy({ session: row.name, window: window.id })}
                                  onPress={() => onPick({ session: row.name, window: window.id })}
                                  onAction={onWindowAction}
                                />
                              ))}
                            </Fragment>
                          ),
                        )}
                      </Section>
                      {waiting === null ? null : (
                        <Section modifiers={LIST_ROWS(palette)}>
                          <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondary)]}>{waiting}</Text>
                        </Section>
                      )}
                      {display.length > 0 ? (
                        <Section
                          header={
                            <GroupHeader
                              symbol="square.on.square"
                              palette={palette}
                              action={closable.length === 0 ? undefined : selecting
                                ? { label: 'Done', says: 'Done Selecting', onPress: () => setChecked(null) }
                                : { label: 'Select', says: 'Select Tabs', onPress: () => setChecked(new Set()) }}>
                              Tabs
                            </GroupHeader>
                          }
                          modifiers={[...LIST_ROWS(palette), id(TABS_ID)]}>
                          {display.map((row) => {
                            if (closed && removed.has(row.key)) return (
                              <Button key={row.key} onPress={closed.undo} modifiers={[accessibilityLabel(`Undo closing ${row.title}`)]}>
                                <HStack modifiers={[frame({ maxWidth: Infinity, minHeight: PAGE_ROW_HEIGHT }), TAPPABLE_ROW]}>
                                  <Text modifiers={[foregroundColor(palette.accent), lineLimit(1)]}>{closed.title}</Text>
                                  <Spacer />
                                  <Text modifiers={[foregroundColor(palette.accent)]}>Undo</Text>
                                </HStack>
                              </Button>
                            );
                            const window = windows.find((candidate) => candidate.id === row.window);
                            return (
                              <HStack key={row.key} modifiers={[opacity(dimTab?.(row) ? 0.5 : 1)]}>
                                <BrowserTabRow
                                  row={row}
                                  elsewhere={window?.current === false ? window : null}
                                  palette={palette}
                                  checked={selecting ? checked.has(row.key) : undefined}
                                  onPress={() => (selecting ? check(row) : onOpenTab(row))}
                                  onClose={() => onCloseTabs([row])}
                                />
                              </HStack>
                            );
                          })}
                        </Section>
                      ) : null}
                    </List>
                  ) : null}
                  {selecting ? (
                    <HStack modifiers={[padding({ top: 12 })]}>
                      <Button
                        label={chosen.length === closable.length ? 'Deselect All' : 'Select All'}
                        onPress={() => setChecked(new Set(chosen.length === closable.length ? [] : closable.map((row) => row.key)))}
                      />
                      <Spacer />
                      <Button
                        label={`Close ${chosen.length} ${chosen.length === 1 ? 'Tab' : 'Tabs'}`}
                        role="destructive"
                        onPress={() => {
                          setChecked(null);
                          onCloseTabs(chosen);
                        }}
                        modifiers={[disabled(chosen.length === 0)]}
                      />
                    </HStack>
                  ) : null}
                </>}
              </SheetLists>
            </VStack>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}

/** Index badge, name, program, and the Agent mark; the Window on screen in the accent. */
function WindowRow({
  row,
  palette,
  chrome,
  indented,
  dimmed,
  onPress,
  onAction,
  busy = false,
}: {
  row: TitleWindowRow;
  palette: SheetPalette;
  chrome: Appearance;
  indented?: boolean;
  dimmed?: boolean;
  /** Its pick or a Window Action on it runs. */
  busy?: boolean;
  onPress: () => void;
  /** Rename Window… and Close Window… in its long-press menu. No menu when undefined. */
  onAction?: (row: TitleWindowRow, action: WindowAction) => void;
}) {
  const button = (
    <Button onPress={onPress} modifiers={[accessibilityLabel(row.name), opacity(dimmed ? 0.5 : 1)]}>
      <HStack
        spacing={10}
        modifiers={[
          frame({ maxWidth: Infinity, minHeight: ROW_HEIGHT }),
          padding({ leading: indented ? 28 : 0 }),
          TAPPABLE_ROW,
        ]}>
        <Text
          modifiers={[
            font({ textStyle: 'caption', weight: 'bold' }),
            frame({ minWidth: 24, minHeight: 24 }),
            foregroundColor(row.current ? '#ffffff' : palette.primary),
            background(row.current ? palette.accent : palette.well),
            cornerRadius(6),
          ]}>
          {String(row.index)}
        </Text>
        <Text
          modifiers={[
            font({ textStyle: 'body' }),
            foregroundColor(row.current ? palette.accent : palette.primary),
          ]}>
          {row.name}
        </Text>
        {row.folder === undefined ? null : (
          <Text modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundColor(palette.secondary)]}>
            {row.folder}
          </Text>
        )}
        {row.program === null ? null : (
          <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondary)]}>
            {row.program}
          </Text>
        )}
        <Spacer />
        {busy ? <ProgressView /> : row.mark === null ? null : <MarkImage mark={row.mark} palette={chrome} />}
      </HStack>
    </Button>
  );
  if (onAction === undefined) return button;
  return (
    <ContextMenu>
      <ContextMenu.Items>
        {WINDOW_ACTIONS.map((action) => (
          <Button
            key={action}
            label={MENU_ITEM[action].label}
            systemImage={MENU_ITEM[action].icon}
            role={MENU_ITEM[action].destructive ? 'destructive' : undefined}
            onPress={() => onAction(row, action)}
            modifiers={[accessibilityLabel(MENU_ITEM[action].label)]}
          />
        ))}
      </ContextMenu.Items>
      <ContextMenu.Trigger>{button}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

/**
 * Every tab is the same plain List on the sheet, so all three scroll, separate
 * their rows and draw a press the same way. The rows' Buttons keep the
 * automatic style: in a List, that is what turns a pressed row grey. A row
 * holds one Button, or a tap on it would press them all.
 */
const SHEET_LIST = [listStyle('plain'), scrollContentBackground('hidden')];

/** A Mail-style list: rows from edge to edge on the sheet, with a hairline between them. */
const LIST_ROWS = (palette: SheetPalette) => [listRowBackground(palette.sheet), listRowInsets({ leading: 0, trailing: 0 })];

/**
 * The Session previews, a card to a row. A card draws its own edge, so no
 * hairline goes between two of them: half a gap above and below each card
 * keeps them a gap apart.
 */
const CARD_ROWS = (palette: SheetPalette) => [
  listRowBackground(palette.sheet),
  listRowInsets({ top: GRID_GAP / 2, bottom: GRID_GAP / 2, leading: 0, trailing: 0 }),
  listRowSeparator('hidden'),
];

/** The header of a group of rows; for pages, with the symbol that says where they are open. `action` is a button at its end, and `says` its name for VoiceOver. */
function GroupHeader({ symbol, palette, action, children }: {
  symbol?: 'square.on.square';
  palette: SheetPalette;
  action?: { label: string; says: string; onPress: () => void };
  children: string;
}) {
  const text = font({ textStyle: 'footnote', weight: 'semibold' });
  return (
    <HStack spacing={6}>
      {symbol === undefined ? null : <Image systemName={symbol} size={13} color={palette.secondary} />}
      <Text modifiers={[text, foregroundColor(palette.secondary)]}>{children}</Text>
      {action === undefined ? null : <>
        <Spacer />
        <Button onPress={action.onPress} modifiers={[buttonStyle('plain'), accessibilityLabel(action.says)]}>
          <Text modifiers={[text, foregroundColor(palette.accent)]}>{action.label}</Text>
        </Button>
      </>}
    </HStack>
  );
}

/** A globe, the page's title and below it its address, in `color`; `value` is what VoiceOver says of where the page is open. */
function PageRow({ title, detail, color, value, checked, palette, onPress }: {
  title: string;
  detail: string;
  color: ColorValue;
  value?: string;
  /** Whether Select has checked the row; undefined while the user selects no rows. */
  checked?: boolean;
  palette: SheetPalette;
  onPress: () => void;
}) {
  return (
    <Button
      onPress={onPress}
      modifiers={[accessibilityLabel(`Tab ${title}`), ...(value === undefined ? [] : [accessibilityValue(value)])]}>
      <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity, minHeight: PAGE_ROW_HEIGHT }), TAPPABLE_ROW]}>
        {checked === undefined
          ? <Image systemName="globe" size={17} color={color === palette.accent ? color : palette.secondary} />
          : <Image systemName={checked ? 'checkmark.circle.fill' : 'circle'} size={20} color={checked ? palette.accent : palette.secondary} />}
        <VStack spacing={2} alignment="leading">
          <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1), foregroundColor(color)]}>{title}</Text>
          <Text modifiers={[font({ textStyle: 'footnote' }), lineLimit(1), foregroundColor(palette.secondary)]}>{detail}</Text>
        </VStack>
        <Spacer />
      </HStack>
    </Button>
  );
}

/**
 * One Browser Tab; the one that the Browser shows is in the accent. Its
 * long-press menu has Close. A swipe does nothing: a page closed by a slip
 * loses its form text on every client.
 */
function BrowserTabRow({ row, elsewhere, checked, palette, onPress, onClose }: {
  row: TabRow;
  elsewhere: TitleWindowRow | null;
  checked?: boolean;
  palette: SheetPalette;
  onPress: () => void;
  onClose: () => void;
}) {
  const page = (
    <PageRow
      title={row.title}
      detail={tabDetail(row, elsewhere)}
      color={row.tab?.active ? palette.accent : palette.primary}
      value={[...(row.phone ? [ON_PHONE] : []), ...(checked ? ['selected'] : [])].join(', ') || undefined}
      checked={canClose(row) ? checked : undefined}
      palette={palette}
      onPress={onPress}
    />
  );
  if (!canClose(row) || checked !== undefined) return page;
  return (
    <ContextMenu>
      <ContextMenu.Items>
        <Button label="Close" systemImage="xmark" role="destructive" onPress={onClose} modifiers={[accessibilityLabel(`Close ${row.title}`)]} />
      </ContextMenu.Items>
      <ContextMenu.Trigger>{page}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

/** The sheet's lists, below the header gap. */
function SheetLists({ children }: { children: ReactNode }) {
  const { appearance } = useSettings();
  return (
    <VStack spacing={0} alignment="leading" modifiers={[environment('colorScheme', appearance), padding({ top: HEADER_TO_CONTENT })]}>
      {children}
    </VStack>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
});
