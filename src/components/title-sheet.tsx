import { useEffect, useState, type ReactNode } from 'react';

import {
  BottomSheet,
  Button,
  ContextMenu,
  Group,
  Host,
  HStack,
  Image,
  Picker,
  ProgressView,
  RNHostView,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  accessibilityValue,
  background,
  buttonStyle,
  cornerRadius,
  environment,
  font,
  foregroundColor,
  frame,
  lineLimit,
  padding,
  pickerStyle,
  tag,
  onGeometryChange,
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
} from '@expo/ui/swift-ui/modifiers';
import { StyleSheet, useWindowDimensions } from 'react-native';

import { useNoticeInset } from './notice-inset';
import { NoticeLayer } from './notice-layer';
import type { ScreenNotice } from '@/domain/screen-notice';

import { tabLabel } from '@/browser/tabs';
import type { Appearance, SheetPalette } from '@/constants/app-theme';
import type { TitleRow, TitleWindowRow } from '@/domain/title-rows';
import { pageDetail, pageMarks, pageName, type WindowPage } from '@/domain/window-pages';
import { HostScreenRowView, rowKey, type TopicRow } from './host-screen-row-view';
import type { HostScreenSection } from '@/domain/host-screen';
import { SessionPreviews, type PreviewCard } from './picker-sheet';
import { TAPPABLE_ROW } from './tappable-row';
import type { TopicDetail } from '@/topics/topic-detail';
import { CHOOSER_LIST_NAMES, type ChooserList, type ChooserLists } from '@/settings/settings';
import { useSettings } from '@/settings/settings-context';
import { MENU_ITEM, WINDOW_ACTIONS, type WindowAction } from '@/topics/session-action';

import { SheetHeader, SheetNote } from './sheet-chrome';
import { MarkImage } from './topic-marks';
import { HEADER_TO_CONTENT, SHEET_PADDING } from './sheet-layout';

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
  /** The pages of the Window on screen: those open on the phone first, then the Mac's Browser Tabs that the phone can open. */
  tabs: WindowPage[];
  onOpenTab: (page: WindowPage) => void;
}

export interface SheetTopics {
  sections: HostScreenSection[];
  palette: Appearance;
  onOpenTopic: (row: TopicRow) => void;
  /** The Topics' wait and refusal, which the layer shows while the Topics tab is open. */
  notices: readonly ScreenNotice[];
  onRetry: () => void;
  /** Whether a Topic card, by its `cardKey`, opens now. */
  isBusy?: (id: string) => boolean;
}

const ROW_HEIGHT = 44;
const TABS_HEADER_HEIGHT = 36;

export function TitleSheet({
  isPresented,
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
  onOpenTab,
}: TitleSheetProps) {
  const { appearance, palette: chrome, sheetPalette: palette } = useSettings();
  const screen = useWindowDimensions();
  const [selected, setSelectedTab] = useState<ChooserList>(lists[0]);
  const selectedTab = isPresented && lists.includes(selected) ? selected : lists[0];
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  useEffect(() => { setSelectedTab(lists[0]); }, [isPresented, lists]);
  const height = screen.height * 0.65;
  const failed = notices.length > 0;
  const layerNotices = selectedTab === 'topics' && topics ? [...notices, ...topics.notices] : notices;

  return (
    <Host matchContents style={styles.host}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(presented) => {
          if (!presented) onDismiss();
        }}>
        <Group
          modifiers={[
            presentationDetents([{ height }, 'large'], { selection: { height } }),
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
                  <Host style={styles.fill} matchContents={false}>
                  <UnderBanner>
                    {lists.length > 1 ? <Picker
                      selection={selectedTab}
                      onSelectionChange={setSelectedTab}
                      modifiers={[pickerStyle('segmented'), accessibilityLabel('Terminal chooser'), padding({ bottom: 12 })]}>
                      {lists.map((list) => <Text key={list} modifiers={[tag(list)]}>{CHOOSER_LIST_NAMES[list]}</Text>)}
                    </Picker> : null}

                    {selectedTab === 'sessions' && <>
                      {sessions.loading && sessions.cards.length === 0 ? <SheetNote palette={palette}>Reading…</SheetNote> : null}
                      {!sessions.loading && sessions.cards.length === 0 && !failed ? <SheetNote palette={palette}>No Sessions</SheetNote> : null}
                      <ScrollView>
                        <SessionPreviews
                          cards={sessions.cards}
                          width={measuredWidth ?? screen.width}
                          onSelect={sessions.onSelect}
                          onAction={sessions.onAction}
                        />
                      </ScrollView>
                    </>}
                    {selectedTab === 'topics' && <ScrollView>
                      <VStack spacing={0} alignment="leading">
                        {topics && topics.sections.length === 0 && topics.notices.length === 0 && !failed ? <SheetNote palette={palette}>No Topics</SheetNote> : null}
                        {topics?.sections.map((section) => <VStack key={section.id} spacing={0} alignment="leading">
                          {section.title ? <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundColor(palette.secondary), padding({ vertical: 8 })]}>{section.title}</Text> : null}
                          {section.rows.map((row, index) => <HStack key={rowKey(row, index)} modifiers={[frame({ minHeight: 56 })]}>
                            <HostScreenRowView row={row} palette={topics.palette} actions={{
                              isBusy: topics.isBusy,
                              onOpenTopic: topics.onOpenTopic,
                              onRetry: topics.onRetry,
                              onOpenSession: () => {},
                              onToggle: () => {},
                            }} />
                          </HStack>)}
                        </VStack>)}
                      </VStack>
                    </ScrollView>}
                    {selectedTab === 'windows' && <>
                      {loading && rows.length === 0 ? (
                        <SheetNote palette={palette}>Reading…</SheetNote>
                      ) : null}
                      {!loading && rows.length === 0 && !failed ? (
                        <SheetNote palette={palette}>No Windows</SheetNote>
                      ) : null}

                      {topic || rows.length > 0 || tabs.length > 0 ? (
                        <ScrollView>
                          <VStack spacing={0} alignment="leading">
                            {topic ? <VStack spacing={6} alignment="leading" modifiers={[padding({ vertical: 12 })]}>
                              <Text modifiers={[font({ size: 20, weight: 'semibold' }), foregroundColor(palette.primary)]}>{topic.label}</Text>
                              {topic.note ? <Text modifiers={[foregroundColor(palette.secondary), accessibilityLabel(`Note ${topic.note}`)]}>{topic.note}</Text> : null}
                              {topic.tags.length ? <Text modifiers={[foregroundColor(palette.secondary)]}>{topic.tags.map((tag) => `#${tag}`).join('  ')}</Text> : null}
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
                                <VStack key={row.name} spacing={0} alignment="leading">
                                  <Button
                                    onPress={() => onPick({ session: row.name, window: null })}
                                    modifiers={[buttonStyle('plain'), accessibilityLabel(`Session ${row.name}`)]}>
                                    <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity, height: ROW_HEIGHT }), TAPPABLE_ROW]}>
                                      {isRowBusy({ session: row.name, window: null }) ? <ProgressView /> : <Image
                                        systemName="terminal"
                                        size={17}
                                        color={row.current ? palette.accent : palette.secondary}
                                      />}
                                      <Text
                                        modifiers={[
                                          font({ size: 17, weight: 'semibold' }),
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
                                </VStack>
                              ),
                            )}
                            {tabs.length > 0 ? (
                              <HStack modifiers={[frame({ maxWidth: Infinity, height: TABS_HEADER_HEIGHT })]}>
                                <Text
                                  modifiers={[font({ size: 13, weight: 'semibold' }), foregroundColor(palette.secondary)]}>
                                  Browser tabs
                                </Text>
                                <Spacer />
                              </HStack>
                            ) : null}
                            {tabs.map((page) => (
                              <TabRow key={page.tab.url} page={page} palette={palette} onPress={() => onOpenTab(page)} />
                            ))}
                          </VStack>
                        </ScrollView>
                      ) : null}
                    </>}
                  </UnderBanner>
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
    <Button onPress={onPress} modifiers={[buttonStyle('plain'), accessibilityLabel(row.name)]}>
      <HStack
        spacing={10}
        modifiers={[
          frame({ maxWidth: Infinity, height: ROW_HEIGHT }),
          padding({ leading: indented ? 28 : 0 }),
          TAPPABLE_ROW,
        ]}>
        <Text
          modifiers={[
            font({ size: 12, weight: 'bold' }),
            frame({ width: 24, height: 24 }),
            foregroundColor(row.current ? '#ffffff' : palette.primary),
            background(row.current ? palette.accent : palette.well),
            cornerRadius(6),
          ]}>
          {String(row.index)}
        </Text>
        <Text
          modifiers={[
            font({ size: 17 }),
            foregroundColor(row.current ? palette.accent : palette.primary),
          ]}>
          {row.name}
        </Text>
        {row.folder === undefined ? null : (
          <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundColor(palette.secondary)]}>
            {row.folder}
          </Text>
        )}
        {row.program === null ? null : (
          <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondary)]}>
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
 * A globe, the page's title and its address; the Tab that the Browser shows in
 * the accent. A page open on the phone has 📱 before its title, and says so
 * to VoiceOver and to a test as the row's value.
 */
function TabRow({ page, palette, onPress }: { page: WindowPage; palette: SheetPalette; onPress: () => void }) {
  const { tab } = page;
  const marks = pageMarks(page).join(', ');
  return (
    <Button
      onPress={onPress}
      modifiers={[buttonStyle('plain'), accessibilityLabel(`Tab ${tabLabel(tab)}`), ...(marks === '' ? [] : [accessibilityValue(marks)])]}>
      <HStack spacing={10} modifiers={[frame({ maxWidth: Infinity, height: ROW_HEIGHT }), TAPPABLE_ROW]}>
        <Image systemName="globe" size={17} color={tab.active ? palette.accent : palette.secondary} />
        <Text
          modifiers={[
            font({ size: 17 }),
            lineLimit(1),
            foregroundColor(tab.active ? palette.accent : palette.primary),
          ]}>
          {pageName(page)}
        </Text>
        <Text modifiers={[font({ size: 13 }), lineLimit(1), foregroundColor(palette.secondary)]}>
          {pageDetail(page)}
        </Text>
        <Spacer />
      </HStack>
    </Button>
  );
}

/** The sheet's lists, below the Banner of its layer and the header gap. */
function UnderBanner({ children }: { children: ReactNode }) {
  const { appearance } = useSettings();
  const inset = useNoticeInset();
  return (
    <VStack spacing={0} alignment="leading" modifiers={[environment('colorScheme', appearance), padding({ top: HEADER_TO_CONTENT + inset })]}>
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
