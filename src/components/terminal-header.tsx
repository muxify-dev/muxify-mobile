import { SymbolView } from 'expo-symbols';
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type ColorValue } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';

import { HeaderBand } from '@/components/header-band';
import { TITLE_LINE_HEIGHT, TitlePill } from '@/components/title-pill';
import { CHAT_COLOURS, type Appearance, type TerminalPalette } from '@/constants/app-theme';
import type { InlineNotice } from '@/domain/inline-notice';
import type { PaneView } from '@/chat/chat-view-choice';
import { optionGroups } from '@/lib/options-table';

/** What the header says the screen is showing. */
export type HeaderTitle = (
  | { kind: 'session'; session: string; program: string | null }
  | { kind: 'topic'; topic: string; program: string | null; session: string }
  /** A sub-agent's chat: its name as the title, and the Pane it runs in, a Topic with its Session or a Session, as the dim line. */
  | { kind: 'thread'; name: string; topic: string | null; session: string }
) & {
  /** The second line of the title while an action runs, waits or fails. */
  notice?: InlineNotice;
};

/**
 * One entry of the ⋯ menu. A table of these is rendered by one map, so the
 * order of the menu is the order of the table and nothing else.
 */
export type OptionsItem =
  | {
      kind: 'action';
      id: string;
      label: string;
      systemImage: SFSymbol;
      run: () => void;
      disabled?: boolean;
      destructive?: boolean;
    }
  | { kind: 'toggle'; id: string; label: string; systemImage: SFSymbol; isOn: boolean; set: (on: boolean) => void }
  | { kind: 'menu'; id: string; label: string; systemImage: SFSymbol; items: OptionsItem[] }
  /** Starts a new section, with a title for a section that names what it acts on. */
  | { kind: 'divider'; id: string; title?: string };

export interface TerminalHeaderProps {
  launching?: boolean;
  statusTitle?: ReactNode;
  approval?: ReactNode;
  /** Starts the title's second line. Undefined while one Host is shown (ADR 0111). */
  hostName?: string;
  /** Null before anything is attached: the header then has no title to show. */
  title: HeaderTitle | null;
  /** The Theme's terminal colours: the header sits on the terminal background. */
  terminal: TerminalPalette;
  /**
   * Set while the Connection Screen covers the Surface: the header then sits on
   * the app's chrome, as the screen below it does, not on the terminal.
   */
  chrome: Appearance | null;
  onTitle: () => void;
  options: OptionsItem[];
  /**
   * The view the active Pane shows, or null when no Agent runs in it: with no
   * Agent there is nothing to switch to, so the Header has no icon.
   */
  view?: PaneView | null;
  /**
   * Set while the Chat View shows: the header then sits on the Chat View's
   * system colours, not on the terminal (ADR 0094).
   */
  chatShown?: boolean;
  onSwitchView?: () => void;
  /** The content area: it starts below the Header. */
  children: ReactNode;
}

/** The Header, and the content area below it. */
export function TerminalHeader({
  launching = false,
  statusTitle,
  approval,
  hostName,
  title,
  terminal,
  chrome,
  onTitle,
  options,
  view = null,
  chatShown = false,
  onSwitchView,
  children,
}: TerminalHeaderProps) {
  // The band matches what is under it (ADR 0092): the Connection Screen, the Chat View, or the terminal.
  const band = chrome ? chrome.background : chatShown ? CHAT_COLOURS.background : terminal.background;
  const tint = chrome ? chrome.toolbarTint : chatShown ? CHAT_COLOURS.label : terminal.foreground;
  const titleColours = chatShown && !chrome ? CHAT_TITLE : terminal;
  return (
    <HeaderBand color={band}>
      <Stack.Screen options={{ headerTintColor: tint, headerShown: !launching }} />
      {statusTitle ?? <HeaderTitleButton approval={approval} title={title} hostName={hostName} colors={titleColours} buttons={view === null ? 1 : 2} onTitle={onTitle} />}
      <Stack.Toolbar placement="right">
        {/* The icon names the view the tap goes to: `>_` in the Chat View, a speech bubble in the Terminal View. */}
        {view === null ? null : (
          <Stack.Toolbar.Button
            icon={view === 'chat' ? 'apple.terminal' : 'bubble.left'}
            accessibilityLabel={view === 'chat' ? 'Terminal View' : 'Chat View'}
            onPress={onSwitchView}
          />
        )}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Options">
          <Stack.Toolbar.Label>Options</Stack.Toolbar.Label>
          {renderOptions(options)}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      {children}
    </HeaderBand>
  );
}

/** The colours of the title's two lines. */
export interface TitleColors {
  foreground: ColorValue;
  dim: ColorValue;
}

/** The title's colours over a Chat View. */
export const CHAT_TITLE: TitleColors = { foreground: CHAT_COLOURS.label, dim: CHAT_COLOURS.secondaryLabel };

/**
 * The Header's title, which opens the Title Sheet. The Terminal Screen's and
 * the Web View's, so that the way to the Title Sheet is the same on both.
 * `detailTestID` names the dim line's first part: the Pane's program, the Web View's page, or a sub-agent's Topic.
 */
export function HeaderTitleButton({ approval, title, hostName, colors, buttons = 1, onTitle, testID = 'header-title', detailTestID = 'pane-command' }: {
  title: HeaderTitle | null;
  hostName?: string;
  colors: TitleColors;
  /** The buttons at the right of the bar, which take room from the title. */
  buttons?: 1 | 2;
  /** With none, the title only names the place, as on a sub-agent's chat: no chevron, no tap. */
  onTitle?: () => void;
  testID?: string;
  detailTestID?: string;
  approval?: ReactNode;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const opens = onTitle !== undefined;
  const notice = title?.notice;
  const name = title && (
    <Pressable onPress={onTitle} disabled={!opens} accessibilityRole={opens ? 'button' : 'header'}
      accessibilityLabel={opens ? 'Open Terminal chooser' : undefined} testID={testID} style={styles.nameRow}>
      <TitleName title={title} terminal={colors} chevron={opens} />
    </Pressable>
  );
  const size = { minWidth: titleRoom(windowWidth, buttons), maxWidth: windowWidth / 2 };
  if (title && (approval || notice)) {
    return (
      <Stack.Title asChild>
        <View style={[styles.title, size]}>
          {name}
          {approval ? <View style={styles.line}>{approval}</View> : notice && (
            <View style={[styles.line, styles.message]}>
              <View accessibilityElementsHidden pointerEvents="none" style={styles.unseen}>
                <TitleDetail title={title} hostName={hostName} terminal={colors} />
              </View>
              <View style={styles.over}><TitleMessage notice={notice} onTitle={onTitle} /></View>
            </View>
          )}
        </View>
      </Stack.Title>
    );
  }
  return (
    <Stack.Title asChild>
      <Pressable
        onPress={onTitle}
        accessibilityRole={opens ? 'button' : 'header'}
        accessibilityLabel={opens ? 'Open Terminal chooser' : undefined}
        testID={testID}
        disabled={title === null || !opens}
        style={[styles.title, size]}>
        {title === null ? null : <TitleLines title={title} hostName={hostName} terminal={colors} detailTestID={detailTestID} chevron={opens} />}
      </Pressable>
    </Stack.Title>
  );
}

/**
 * The least width of a title: what the bar can show in its centre beside its buttons, in points. A pill gets at least
 * this room, also under a short name.
 */
function titleRoom(windowWidth: number, buttons: 1 | 2): number {
  const side = buttons === 2 ? 136 : 73;
  return Math.min(200, windowWidth / 2, Math.max(130, windowWidth - 2 * side));
}

/** The message in the second line. It lies over the line that it replaces, so the title keeps its width and its place. */
function TitleMessage({ notice, onTitle }: { notice: InlineNotice; onTitle?: () => void }) {
  if (notice.kind === 'pick' || notice.kind === 'pick-failed') {
    const waiting = notice.kind === 'pick';
    return (
      <Pressable testID="header-pick" accessibilityRole="button"
        accessibilityLabel={waiting ? `${notice.text} waits · Cancel` : notice.text}
        onPress={waiting ? notice.cancel : onTitle}
        style={[styles.detail, styles.pick, waiting ? styles.waiting : styles.failed]}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.program, waiting ? styles.waitingText : styles.failedText]}>
          {notice.text}
        </Text>
        {waiting ? (
          <Text maxFontSizeMultiplier={1.2} style={[styles.program, styles.waitingText, styles.cancel]}>
            {' waits · '}<Text style={styles.underline}>Cancel</Text>
          </Text>
        ) : null}
      </Pressable>
    );
  }
  const action = notice.kind === 'problem' ? notice.more.actions[0] : undefined;
  return (
    <Pressable testID="header-doing" accessibilityRole={action ? 'button' : 'text'} accessibilityLabel={notice.text}
      disabled={!action || action.disabled} onPress={action?.onPress} hitSlop={PILL_REACH} style={styles.detail}>
      <TitlePill fits text={notice.text} action={action?.label}
        tone={notice.kind === 'problem' ? 'problem' : notice.kind === 'busy' ? 'busy' : 'info'} />
    </Pressable>
  );
}

function TitleName({ title, terminal, chevron }: { title: HeaderTitle; terminal: TitleColors; chevron: boolean }) {
  const { name, nameTestID } = titleParts(title);
  return (
    <>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
        style={[styles.name, { color: terminal.foreground }]}
        accessibilityHint={chevron ? 'Opens the Terminal chooser' : undefined}
        testID={nameTestID}>
        {name}
      </Text>
      {chevron ? <SymbolView name="chevron.down" tintColor={terminal.foreground} size={11} style={styles.chevron} /> : null}
    </>
  );
}

function TitleLines({ title, hostName, terminal, detailTestID, chevron }: { title: HeaderTitle; hostName: string | undefined; terminal: TitleColors; detailTestID: string; chevron: boolean }) {
  return (
    <>
      <View style={styles.nameRow}>
        <TitleName title={title} terminal={terminal} chevron={chevron} />
      </View>
      <TitleDetail title={title} hostName={hostName} terminal={terminal} detailTestID={detailTestID} />
    </>
  );
}

/** The program, Session and Host of a title. Without `detailTestID` it only holds the width of the line. */
function TitleDetail({ title, hostName, terminal, detailTestID }: { title: HeaderTitle; hostName: string | undefined; terminal: TitleColors; detailTestID?: string }) {
  const { detail, session } = titleParts(title);
  const dot = <Text maxFontSizeMultiplier={1.2} style={[styles.program, styles.dot, { color: terminal.dim }]}> · </Text>;
  return (
    <View style={[styles.detail, styles.line]}>
      {hostName === undefined ? null : (
        <>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.program, styles.hostName, { color: terminal.dim }]} testID={detailTestID && 'header-host'}>
            {hostName}
          </Text>
          {detail === null && session === null ? null : dot}
        </>
      )}
      {detail === null ? null : (
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.2}
          style={[styles.program, session !== null && styles.topicProgram, session !== null && hostName !== undefined && styles.programAfterHost, { color: terminal.dim }]}
          testID={detailTestID}>
          {detail}
        </Text>
      )}
      {session === null ? null : (
        <>
          {detail === null ? null : dot}
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={[styles.session, { color: terminal.dim }]}
            testID={detailTestID && 'attached-session'}>
            {session}
          </Text>
        </>
      )}
    </View>
  );
}

function titleParts(title: HeaderTitle): { name: string; nameTestID: string; detail: string | null; session: string | null } {
  switch (title.kind) {
    case 'session':
      return { name: title.session, nameTestID: 'attached-session', detail: title.program, session: null };
    case 'topic':
      return { name: title.topic, nameTestID: 'topic-title', detail: title.program, session: title.session };
    case 'thread':
      return { name: title.name, nameTestID: 'thread-name', detail: title.topic, session: title.session };
  }
}

function renderOptions(items: OptionsItem[]): ReactNode[] {
  return optionGroups(items).map((group) => (
    <Stack.Toolbar.Menu key={group.id} inline title={group.title}>
      {group.items.map((item) => {
        switch (item.kind) {
          case 'action':
            return (
              <Stack.Toolbar.MenuAction
                key={item.id}
                icon={item.systemImage}
                onPress={item.run}
                disabled={item.disabled}
                destructive={item.destructive}>
                {item.label}
              </Stack.Toolbar.MenuAction>
            );
          case 'toggle':
            return (
              <Stack.Toolbar.MenuAction
                key={item.id}
                icon={item.systemImage}
                isOn={item.isOn}
                onPress={() => item.set(!item.isOn)}>
                {item.label}
              </Stack.Toolbar.MenuAction>
            );
          case 'menu':
            return (
              <Stack.Toolbar.Menu key={item.id} icon={item.systemImage}>
                <Stack.Toolbar.Label>{item.label}</Stack.Toolbar.Label>
                {renderOptions(item.items)}
              </Stack.Toolbar.Menu>
            );
        }
      })}
    </Stack.Toolbar.Menu>
  ));
}

/** The pill is lower than a finger: a tap beside it or under it, still in the bar, counts. */
const PILL_REACH = { top: 2, bottom: 8, left: 16, right: 16 };

const styles = StyleSheet.create({
  title: {
    minHeight: 44,
    flexShrink: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%' },
  chevron: { width: 11, height: 11 },
  name: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '600',
  },
  detail: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
  },
  line: { height: TITLE_LINE_HEIGHT, maxWidth: '100%', justifyContent: 'center' },
  message: { alignSelf: 'stretch', alignItems: 'center' },
  unseen: { opacity: 0, maxWidth: '100%' },
  over: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  pick: { borderRadius: 8, paddingHorizontal: 6, overflow: 'hidden' },
  waiting: { backgroundColor: '#ffd9a0' },
  waitingText: { color: '#5c3200', fontWeight: '600' },
  failed: { backgroundColor: '#ffc9c5' },
  failedText: { color: '#7a0a00', fontWeight: '600' },
  cancel: { flexShrink: 0 },
  underline: { textDecorationLine: 'underline' },
  program: {
    fontSize: 12,
    lineHeight: 14,
    flexShrink: 1,
    fontWeight: '500',
  },
  /** In points: a percentage is of a line that is only as wide as its text, so it cuts a name that has room. */
  hostName: { flexShrink: 0, maxWidth: 124 },
  programAfterHost: { maxWidth: 64 },
  dot: { flexShrink: 0 },
  topicProgram: {
    flexShrink: 0,
    maxWidth: '50%',
  },
  session: {
    fontSize: 11,
    lineHeight: 14,
    flexShrink: 1,
  },
});
