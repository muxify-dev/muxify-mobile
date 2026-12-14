import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useMemo, useState } from 'react';
import { Linking, StyleSheet, Text, useWindowDimensions } from 'react-native';

import type { EntryThread } from '@/chat/conversation';
import { linkOpen } from '@/browser/link-rule';
import { entryReader } from '@/chat/older-entries';
import { ChatView, useChatNotices } from '@/components/chat-view';
import { HeaderBand } from '@/components/header-band';
import { HeaderTitleButton } from '@/components/terminal-header';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { useConversation } from '@/hooks/use-conversation';
import { openThreadPhoneTab, readThreadParams, threadRoute, type ChatThreadParams } from '@/navigation/chat-thread-route';
import { usePushEnded } from '@/navigation/use-push-ended';
import { NoticeLayer } from '@/components/notice-layer';
import { noticesOf } from '@/domain/screen-notice';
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
  const { settings, terminal, appearance } = useSettings();
  const router = useRouter();
  const navigation = useNavigation();
  const { width } = useWindowDimensions();
  const [focused, setFocused] = useState(navigation.isFocused());
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  const pushEnded = usePushEnded();

  const hostId = params?.hostId;
  const { feed, server, addOlder } = useConversation(hostId, params?.target ?? null, { active: focused, watch: false });
  const read = useMemo(() => (server === null ? null : entryReader(server)), [server]);
  const conversation = feed.kind === 'following' ? feed.conversation : null;
  // The Host sends the list of sub-agents only on the Pane's feed, so the thread follows its Pane too, for the list.
  const pane = params?.pane ?? null;
  const paneTarget = useMemo(() => (pane === null ? null : { pane }), [pane]);
  const { feed: paneFeed } = useConversation(hostId, paneTarget, { active: focused, watch: false });
  const subagents = paneFeed.kind === 'following' ? paneFeed.conversation.subagents : null;
  const chat = useChatNotices({ conversation, subagents, read, onOlder: addOlder, onLeave: { label: 'Back', onPress: router.back } });
  // A sub-agent that this one started opens with the Pane's conversation as its parent too, as the Host finds it from there.
  const parent = params?.target.thread.parent ?? null;
  const title = params?.title ?? null;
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
      openThreadPhoneTab(router, { hostId, window, url: open.url });
    } else if (open.kind !== 'tap') {
      void Linking.openURL(open.url).catch(() => undefined);
    }
  }, [hostId, router, window]);

  return (
    <HeaderBand color={terminal.background}>
      <Stack.Screen options={{ headerTintColor: terminal.foreground }} />
      <HeaderTitleButton title={title} colors={terminal} testID="thread-title" detailTestID="thread-topic" />
      <StatusBar style={appearance === 'light' ? 'dark' : 'light'} />
      <NoticeLayer
        notices={conversation === null ? noticesOf(feed.kind === 'waiting' && { kind: 'wait', key: 'chat-thread', title: 'Loading…' }) : chat.notices}
        dimColor={terminal.background}
        style={{ backgroundColor: terminal.background }}
        testID="chat-thread">
        {params === null ? (
          <Text style={[styles.note, { color: terminal.dim }]}>This sub-agent is not known.</Text>
        ) : conversation === null ? (
          feed.kind === 'waiting' ? null : (
            <Text style={[styles.note, { color: terminal.dim }]} testID="chat-thread-waiting">
              The Host cannot show this sub-agent.
            </Text>
          )
        ) : (
          <ChatView
            scrollKey={`${params.hostId}\u0000thread\u0000${params.target.thread.id}`}
            conversation={conversation}
            statusSince={null}
            palette={terminal}
            chat={chat}
            appearance={appearance}
            swipe={null}
            width={width}
            shown
            read={read}
            nativeChosen={settings.nativeChatList}
            onOpenThread={openThread}
            onLink={openLink}
            running={pushEnded}
          />
        )}
      </NoticeLayer>
    </HeaderBand>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  note: { padding: 24, textAlign: 'center', fontSize: 15 },
});
