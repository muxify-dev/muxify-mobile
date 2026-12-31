import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, useWindowDimensions } from 'react-native';

import type { EntryThread } from '@/chat/conversation';
import { runLinkAction } from '@/browser/link-actions';
import { linkOpen } from '@/browser/link-rule';
import type { LinkAction } from '@/chat/chat-list-contract';
import { ChatView, useChatNotices } from '@/components/chat-view';
import { HeaderBand } from '@/components/header-band';
import { CHAT_TITLE, HeaderTitleButton } from '@/components/terminal-header';
import { TerminalResultSheet } from '@/components/terminal-result';
import { CHAT_COLOURS } from '@/constants/app-theme';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useConversation } from '@/hooks/use-conversation';
import { openThreadPhoneTab, readThreadParams, threadRoute, type ChatThreadParams } from '@/navigation/chat-thread-route';
import { NoticeLayer } from '@/components/notice-layer';
import { useHostName } from '@/hooks/use-host-name';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { useSettings } from '@/settings/settings-context';

const say = speakingAs(deviceLog(), 'chat');

/**
 * A sub-agent's own chat, pushed from its thread row. It follows the thread's
 * conversation by its id, in place of a Pane, and only reads: the user cannot
 * type to a sub-agent, so it has no Composer, and a thread has no Status, so
 * it has no Status row. Its Approvals come on the Pane's feed (contract
 * problem 11). Back returns to the Pane's Chat View, which kept its place.
 */
export default function ChatThreadScreen() {
  const raw = useLocalSearchParams<Partial<Record<keyof ChatThreadParams, string>>>();
  // The route's params stay one object while the route stays, so the target and title keep their identity.
  const params = useMemo(() => readThreadParams(raw), [raw]);
  const { appearance } = useSettings();
  const router = useRouter();
  const { raise, notices: raisedNotices } = useRaisedNotices('thread-link');
  const navigation = useNavigation();
  const { width } = useWindowDimensions();
  const barHeight = useHeaderHeight();
  const [focused, setFocused] = useState(navigation.isFocused());
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  const hostId = params?.hostId;
  const { feed, readEntries: read, addOlder } = useConversation(hostId, params?.target ?? null, { active: focused, watch: false });
  const conversation = feed.kind === 'following' ? feed.conversation : null;
  // The Host sends the list of sub-agents only on the Pane's feed, so the thread follows its Pane too, for the lists.
  const pane = params?.pane ?? null;
  const paneTarget = useMemo(() => (pane === null ? null : { pane }), [pane]);
  const { feed: paneFeed } = useConversation(hostId, paneTarget, { active: focused, watch: false });
  const subagents = paneFeed.kind === 'following' ? paneFeed.conversation.subagents : null;
  const tasks = paneFeed.kind === 'following' ? paneFeed.conversation.tasks : null;
  // Back from the sheet of a stopped chat: the screen goes when the sheet is gone.
  const leaving = useRef(false);
  const chat = useChatNotices({
    chatKey: params?.target.thread.id ?? null, shown: conversation !== null, conversation, subagents, tasks, read, onOlder: addOlder,
    onLeave: { label: 'Back', onPress: () => { leaving.current = true; } },
  });
  const leaveAfterSheet = useCallback(() => {
    if (!leaving.current) return;
    leaving.current = false;
    router.back();
  }, [router]);
  // A sub-agent that this one started opens with the Pane's conversation as its parent too, as the Host finds it from there.
  const parent = params?.target.thread.parent ?? null;
  const title = params?.title ?? null;
  const hostName = useHostName(hostId);
  const window = params?.window ?? null;
  const openThread = useCallback((next: EntryThread) => {
    if (hostId === undefined || parent === null) return;
    say(`opens a sub-agent's chat (${next.kind}) from a sub-agent's chat`);
    router.push(threadRoute({ hostId, thread: next, parent, pane, title, window }));
  }, [hostId, parent, pane, router, title, window]);
  // A thread opened with no Window, by a route from before it had one, hands a web link to iOS.
  const openLink = useCallback((url: string) => {
    const open = linkOpen(url, 'chat');
    if (open.kind === 'phoneTab' && hostId !== undefined && window !== null) {
      say(`a tap on ${open.url} opens a Phone Tab of ${window}`);
      openThreadPhoneTab(router, { window, url: open.url });
    } else if (open.kind !== 'tap') {
      void Linking.openURL(open.url).catch(() => undefined);
    }
  }, [hostId, router, window]);
  /** An item of a link's menu, other than Open (ADR 0100). */
  const linkAction = useCallback((url: string, action: LinkAction) => {
    say(`link menu: ${action} ${url}`);
    runLinkAction(url, action, raise);
  }, [raise]);

  return (
    <HeaderBand color={CHAT_COLOURS.background}>
      <Stack.Screen options={{ headerTintColor: CHAT_COLOURS.label }} />
      <HeaderTitleButton title={title && chat.status ? { ...title, notice: chat.status } : title} hostName={hostName} colors={CHAT_TITLE} testID="thread-title" detailTestID="thread-topic" />
      <StatusBar style={appearance === 'light' ? 'dark' : 'light'} />
      {/* The link menu closes before the action returns. */}
      <NoticeLayer
        notices={raisedNotices}
        style={{ backgroundColor: CHAT_COLOURS.background }}
        testID="chat-thread">
        {params === null ? (
          <Text style={[styles.note, { color: CHAT_COLOURS.secondaryLabel }]}>This sub-agent is not known.</Text>
        ) : conversation === null ? (
          feed.kind === 'waiting' ? <Text style={[styles.note, { color: '#cc8100' }]}>Loading…</Text> : (
            <Text style={[styles.note, { color: CHAT_COLOURS.secondaryLabel }]} testID="chat-thread-waiting">
              The Host cannot show this sub-agent.
            </Text>
          )
        ) : (
          <ChatView
            scrollKey={`${params.hostId}\u0000thread\u0000${params.target.thread.id}`}
            conversation={conversation}
            statusSince={null}
            chat={chat}
            appearance={appearance}
            swipe={null}
            width={width}
            barHeight={barHeight}
            shown
            read={read}
            onOpenThread={openThread}
            onLink={openLink}
            onLinkAction={linkAction}
            raise={raise}
          />
        )}
        <TerminalResultSheet {...chat.stopped} onDismissed={leaveAfterSheet} />
      </NoticeLayer>
    </HeaderBand>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  note: { padding: 24, textAlign: 'center', fontSize: 15 },
});
