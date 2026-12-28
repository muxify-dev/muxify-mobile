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
  RNHostView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  useNativeState,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  accessibilityValue,
  background,
  cornerRadius,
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

import { NoticeLayer } from './notice-layer';
import type { ScreenNotice } from '@/domain/screen-notice';

import type { Appearance, SheetPalette } from '@/constants/app-theme';
import { titleWindows, type TitleRow, type TitleWindowRow } from '@/domain/title-rows';
import { phoneDetail, phoneValue, type MacPage, type PhonePage, type WindowPages } from '@/domain/window-pages';
import { tabAddress } from '@/browser/tabs';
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
  window: number | null;
}

export interface TitleSheetProps {
  isPresented: boolean;
  /** Where the Windows list starts when the sheet opens: at its top, or at Phone tabs (ADR 0079). */
  startAt?: 'phone-tabs';
  lists: ChooserLists;
  onDismiss: () => void;
  rows: TitleRow[];
  topic?: TopicDetail | null;
  /** A Topic read in flight with nothing read before it. */
  loading: boolean;
  /** What the sheet's own layer says: a failed read or pick, the Topics' wait or refusal (ADR 0060). The lists say no "No Sessions" while it has one. */
  notices: readonly ScreenNotice[];
  /** `onAction` is an item of a Session card's long-press menu, which `PreviewCard.menu` holds. */
  sessions: { cards: PreviewCard[]; loading: boolean; onSelect: (id: string) => void; onAction?: (id: string, action: string) => void };
  topics?: SheetTopics;
  onPick: (pick: TitlePick) => void;
  /** An Action of a Window row's long-press menu. Undefined while the Host Server offers none, as in Sessions only. */
  onWindowAction?: (row: TitleWindowRow, action: WindowAction) => void;
  /** Whether a pick of this row, or a Window Action on it, runs now: the row shows a spinner. `session` is null for the Session on screen. */
  isRowBusy?: (pick: TitlePick, windowId?: string) => boolean;
  /** Phone tabs, of every Window the list shows, and Opened on Mac, of the Window on screen. */
  tabs: WindowPages;
  onOpenPhone: (page: PhonePage) => void;
  onOpenMac: (page: MacPage) => void;
  /** Close Page, for a Phone tabs row. */
  onClosePhone: (page: PhonePage) => void;
  /** Closes the page's Tabs on the Host, for an Opened on Mac row. */
  onCloseMac: (page: MacPage) => void;
  /** Says that changes of the Tabs wait for the Host; null when none does. */
  waiting: string | null;
}

export interface SheetTopics {
  sections: HostScreenSection[];
  palette: Appearance;
  onOpenTopic: (row: TopicRow) => void;
  /** The Topics' wait and refusal, which the layer shows while the Topics tab is open. */
  notices: readonly ScreenNotice[];
  /** Whether a Topic card, by its `cardKey`, opens now. */
  isBusy?: (id: string) => boolean;
}

/** The sheet's own lines in the App Log: when it is asked to show or close, and when UIKit's dismissal ends (#262). */
const say = speakingAs(deviceLog(), 'screen');

const ROW_HEIGHT = 44;
const PAGE_ROW_HEIGHT = 56;
const PHONE_TABS_ID = 'phone-tabs';

export function TitleSheet({
  isPresented,
  startAt,
  lists,
  onDismiss,
  rows,
  topic,
  loading,
  notices,
  sessions,
  topics,
  onPick,
  onWindowAction,
  isRowBusy = () => false,
  tabs,
  onOpenPhone,
  onOpenMac,
  onClosePhone,
  onCloseMac,
  waiting,
}: TitleSheetProps) {
  const { appearance, palette: chrome, sheetPalette: palette } = useSettings();
  const screen = useWindowDimensions();
  const [selected, setSelectedTab] = useState<ChooserList>(lists[0]);
  const selectedTab = isPresented && lists.includes(selected) ? selected : lists[0];
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  useEffect(() => { setSelectedTab(lists[0]); }, [isPresented, lists]);
  // The native List scrolls to the view whose `id` this state names; null leaves it at its top.
  const scrolledTo = useNativeState<string | null>(null);
  const startsAtPhoneTabs = isPresented && startAt === 'phone-tabs' && selectedTab === 'windows' && tabs.phone.length > 0;
  useEffect(() => { scrolledTo.set(startsAtPhoneTabs ? PHONE_TABS_ID : null); }, [scrolledTo, startsAtPhoneTabs]);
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
  const height = screen.height * 0.65;
  const failed = notices.length > 0;
  const windows = titleWindows(rows);
  const layerNotices = selectedTab === 'topics' && topics ? [...notices, ...topics.notices] : notices;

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
            <SheetHeader title="Choose" onDismiss={onDismiss} />

            {/* The sheet is its own screen: its Banner is drawn here, below the header that dismisses it. */}
            <ZStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
              <RNHostView>
                <NoticeLayer notices={layerNotices} dimColor={palette.sheet} style={styles.fill} testID="title-sheet-layer">
                  <Host style={styles.fill} matchContents={false} modifiers={[DENSE_ROW_TEXT]}>
                  <SheetLists>
                    {lists.length > 1 ? <Picker
                      selection={selectedTab}
                      onSelectionChange={setSelectedTab}
                      modifiers={[pickerStyle('segmented'), accessibilityLabel('Terminal chooser'), padding({ bottom: 12 })]}>
                      {lists.map((list) => <Text key={list} modifiers={[tag(list)]}>{CHOOSER_LIST_NAMES[list]}</Text>)}
                    </Picker> : null}

                    {selectedTab === 'sessions' && <>
                      {sessions.loading && sessions.cards.length === 0 ? <SheetNote palette={palette}>Reading…</SheetNote> : null}
                      {!sessions.loading && sessions.cards.length === 0 && !failed ? <SheetNote palette={palette}>No Sessions</SheetNote> : null}
                      {sessions.cards.length > 0 ? (
                        <List modifiers={SHEET_LIST}>
                          <Section modifiers={CARD_ROWS(palette)}>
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
                              {section.rows.map((row, index) => <HStack key={rowKey(row, index)} modifiers={[frame({ minHeight: 56 })]}>
                                <HostScreenRowView row={row} palette={topics.palette} actions={{
                                  isBusy: topics.isBusy,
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

                      {topic || rows.length > 0 || tabs.phone.length > 0 || tabs.mac.length > 0 ? (
                        <List modifiers={[...SHEET_LIST, scrollPosition(scrolledTo, { anchor: 'top' })]}>
                          <Section modifiers={LIST_ROWS(palette)}>
                            {topic ? <VStack spacing={6} alignment="leading" modifiers={[padding({ vertical: 12 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                              <Text modifiers={[font({ textStyle: 'title3', weight: 'semibold' }), foregroundColor(palette.primary)]}>{topic.label}</Text>
                              {topic.note ? <Text modifiers={[foregroundColor(palette.secondary), accessibilityLabel(`Note ${topic.note}`)]}>{topic.note}</Text> : null}
                            </VStack> : null}
                            {rows.map((row) =>
                              row.kind === 'window' ? (
                                <WindowRow
                                  key={row.session === undefined ? row.index : `${row.session}:${row.id}`}
                                  row={row}
                                  palette={palette}
                                  chrome={chrome}
                                  busy={isRowBusy({ session: row.session ?? null, window: row.index }, row.id)}
                                  onPress={() => onPick({ session: row.session ?? null, window: row.index })}
                                  onAction={onWindowAction}
                                />
                              ) : (
                                <Fragment key={row.name}>
                                  <Button
                                    onPress={() => onPick({ session: row.name, window: null })}
                                    modifiers={[accessibilityLabel(`Session ${row.name}`)]}>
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
                                      key={window.index}
                                      row={window}
                                      palette={palette}
                                      chrome={chrome}
                                      indented
                                      busy={isRowBusy({ session: row.name, window: window.index }, window.id)}
                                      onPress={() => onPick({ session: row.name, window: window.index })}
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
                          {tabs.phone.length > 0 ? (
                            <Section header={<GroupHeader symbol="iphone" palette={palette}>Phone tabs</GroupHeader>} modifiers={[...LIST_ROWS(palette), id(PHONE_TABS_ID)]}>
                              {tabs.phone.map((page) => {
                                const window = windows.find((candidate) => candidate.id === page.phone.window);
                                return (
                                  <PhoneTabRow
                                    key={`${page.phone.window}:${page.phone.url}`}
                                    page={page}
                                    elsewhere={window?.current === false ? window : null}
                                    palette={palette}
                                    chrome={chrome}
                                    onPress={() => onOpenPhone(page)}
                                    onClose={() => onClosePhone(page)}
                                  />
                                );
                              })}
                            </Section>
                          ) : null}
                          {tabs.mac.length > 0 ? (
                            <Section header={<GroupHeader symbol="laptopcomputer" palette={palette}>Opened on Mac</GroupHeader>} modifiers={LIST_ROWS(palette)}>
                              {tabs.mac.map((page) => (
                                <MacTabRow key={page.tab.url} page={page} palette={palette} onPress={() => onOpenMac(page)} onClose={() => onCloseMac(page)} />
                              ))}
                            </Section>
                          ) : null}
                        </List>
                      ) : null}
                    </>}
                  </SheetLists>
                  </Host>
                </NoticeLayer>
              </RNHostView>
            </ZStack>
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
  onPress,
  onAction,
  busy = false,
}: {
  row: TitleWindowRow;
  palette: SheetPalette;
  chrome: Appearance;
  indented?: boolean;
  /** Its pick or a Window Action on it runs. */
  busy?: boolean;
  onPress: () => void;
  /** Rename Window… and Close Window… in its long-press menu. No menu when undefined. */
  onAction?: (row: TitleWindowRow, action: WindowAction) => void;
}) {
  const button = (
    <Button onPress={onPress} modifiers={[accessibilityLabel(row.name)]}>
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

/** The header of a group of rows; for pages, with the symbol that says where they are open. */
function GroupHeader({ symbol, palette, children }: { symbol?: 'iphone' | 'laptopcomputer'; palette: SheetPalette; children: string }) {
  return (
    <HStack spacing={6}>
      {symbol === undefined ? null : <Image systemName={symbol} size={13} color={palette.secondary} />}
      <Text modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundColor(palette.secondary)]}>{children}</Text>
    </HStack>
  );
}

/** A globe, the page's title and below it its address, in `color`; `value` is what VoiceOver says of where the page is open. */
function PageRow({ title, detail, color, value, palette, onPress }: {
  title: string;
  detail: string;
  color: ColorValue;
  value?: string;
  palette: SheetPalette;
  onPress: () => void;
}) {
  return (
    <Button
      onPress={onPress}
      modifiers={[accessibilityLabel(`Tab ${title}`), ...(value === undefined ? [] : [accessibilityValue(value)])]}>
      <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity, minHeight: PAGE_ROW_HEIGHT }), TAPPABLE_ROW]}>
        <Image systemName="globe" size={17} color={color === palette.accent ? color : palette.secondary} />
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
 * A page open on the phone. Close is a swipe to the left, which a full swipe
 * does not do by itself (a page closed loses its form text and its scroll), and
 * the row's long-press menu. VoiceOver lists both as the row's actions.
 */
function PhoneTabRow({ page, elsewhere, palette, chrome, onPress, onClose }: {
  page: PhonePage;
  elsewhere: TitleWindowRow | null;
  palette: SheetPalette;
  chrome: Appearance;
  onPress: () => void;
  onClose: () => void;
}) {
  return (
    <SwipeActions>
      <ContextMenu>
        <ContextMenu.Items>
          <Button label="Close" systemImage="xmark" role="destructive" onPress={onClose} modifiers={[accessibilityLabel(`Close ${page.title}`)]} />
        </ContextMenu.Items>
        <ContextMenu.Trigger>
          <PageRow
            title={page.title}
            detail={phoneDetail(page, elsewhere)}
            color={palette.primary}
            value={phoneValue(page)}
            palette={palette}
            onPress={onPress}
          />
        </ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions allowsFullSwipe={false}>
        <Button
          label="Close"
          systemImage="xmark"
          role="destructive"
          onPress={onClose}
          // Said outright, as on the Hosts screen: the list's own tint paints the role's red over.
          modifiers={[tint(chrome.destructive), accessibilityLabel(`Close ${page.title}`)]}
        />
      </SwipeActions.Actions>
    </SwipeActions>
  );
}

/**
 * A Browser Tab of the Mac that the phone has not opened; the Tab that the
 * Browser shows is in the accent. Its long-press menu has Close, when the Host
 * takes edits of its Tabs.
 */
function MacTabRow({ page, palette, onPress, onClose }: { page: MacPage; palette: SheetPalette; onPress: () => void; onClose: () => void }) {
  const row = (
    <PageRow
      title={page.title}
      detail={tabAddress(page.tab)}
      color={page.tab.active ? palette.accent : palette.primary}
      palette={palette}
      onPress={onPress}
    />
  );
  if (page.ids.length === 0) return row;
  return (
    <ContextMenu>
      <ContextMenu.Items>
        <Button label="Close" systemImage="xmark" role="destructive" onPress={onClose} modifiers={[accessibilityLabel(`Close ${page.title}`)]} />
      </ContextMenu.Items>
      <ContextMenu.Trigger>{row}</ContextMenu.Trigger>
    </ContextMenu>
  );
}

/** The sheet's lists, below the header gap. A Banner floats over them (ADR 0071). */
function SheetLists({ children }: { children: ReactNode }) {
  const { appearance } = useSettings();
  return (
    <VStack spacing={0} alignment="leading" modifiers={[environment('colorScheme', appearance), padding({ top: HEADER_TO_CONTENT })]}>
      {children}
    </VStack>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  host: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
});
