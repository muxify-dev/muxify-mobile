import { Stack } from 'expo-router';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import type { HostFeedState } from '@/components/home-host-feed';
import type { Appearance } from '@/constants/app-theme';
import { menu, useProblemMenu } from '@/ssh/link-faults/menu';
import { homeLine } from '@/domain/host-status';
import { showWaitingText } from '@/domain/order-wait';
import { useWaiting } from '@/hooks/use-touch-hold';
import type { Host as HostRecord } from '@/storage/records';

/** Order changes still have Show. A Host problem has its own line in the title. */
export function HostsMenu({ feeds, hosts, hiddenHosts, palette, movingTitle, onHide, onCancelMove = null }: {
  palette: Appearance;
  movingTitle?: string | null;
  feeds: readonly HostFeedState[];
  hosts: readonly HostRecord[];
  hiddenHosts: readonly HostRecord[];
  onHide: (hostId: string, hidden: boolean) => void;
  /** Set while a card moves: the bar shows Cancel, which ends the move. */
  onCancelMove?: (() => void) | null;
}) {
  const feedOf = (hostId: string) => feeds.find((feed) => feed.host.id === hostId);
  const statuses = feeds.flatMap((feed) => (feed.status === null ? [] : [feed.status]));
  const { waiting, show } = useWaiting();
  const waitingNames = waiting === null ? [] : hosts.filter((host) => waiting.hosts.includes(host.id)).map((host) => host.displayName);
  const shown = waiting !== null && waitingNames.length > 0;
  const count = useProblemMenu().active.length;
  const status = homeLine(statuses);
  const canStop = !status && count > 0 && movingTitle == null;
  const line = status ?? (canStop ? {
    text: `${count} ${count === 1 ? 'problem' : 'problems'} on · Stop`,
    retry: [], failed: false, edit: undefined,
  } : null);
  const title = movingTitle != null ? `Moving ${movingTitle}` : count ? 'Hosts · Test' : 'Hosts';
  const { width } = useWindowDimensions();
  const action = canStop ? 'Stop' : line?.retry.length && line.text.endsWith('Try now') ? 'Try now' : null;
  const edit = line?.edit;
  const act = canStop ? menu.stopAll : edit ? () => feedOf(edit)?.edit()
    : line?.retry.length ? () => line.retry.forEach((id) => feedOf(id)?.retry()) : undefined;
  return (
    <>
      <Stack.Title asChild>
        <Pressable
          testID="hosts-title"
          accessibilityLabel={line?.text ?? title}
          accessibilityValue={count ? { text: title } : undefined}
          accessibilityRole={act ? 'button' : 'header'}
          disabled={!act}
          onPress={act}
          style={{ height: 44, width: width / 2, alignItems: 'center', justifyContent: 'center' }}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={{ color: palette.toolbarTint, fontSize: 17, fontWeight: '600', lineHeight: 21 }}>{title}</Text>
          <View style={{ height: 17, maxWidth: '100%', justifyContent: 'center' }}>
            {line && (
              <View style={{
                maxWidth: '100%', borderRadius: 8, paddingHorizontal: 6,
                backgroundColor: canStop ? '#cfe3ff' : line.failed ? '#ffc9c5' : '#ffd9a0',
              }}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.1}
                  style={{ fontSize: 13, lineHeight: 16, fontWeight: '600', color: canStop ? '#003a80' : line.failed ? '#7a0a00' : '#5c3200' }}>
                  {action ? <>{line.text.slice(0, -action.length)}<Text style={{ textDecorationLine: 'underline' }}>{action}</Text></> : line.text}
                </Text>
              </View>
            )}
          </View>
        </Pressable>
      </Stack.Title>
      <Stack.Toolbar placement="right">
        {shown ? (
          <Stack.Toolbar.Menu icon="arrow.up.arrow.down" accessibilityLabel="Waiting changes">
            <Stack.Toolbar.Badge>{String(waiting.count)}</Stack.Toolbar.Badge>
            <Stack.Toolbar.MenuAction icon="arrow.up.arrow.down" onPress={show}>{showWaitingText(waitingNames, waiting.count)}</Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        ) : null}
        {onCancelMove !== null ? (
          <Stack.Toolbar.Button accessibilityLabel="Cancel Move" onPress={onCancelMove}>Cancel</Stack.Toolbar.Button>
        ) : (
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Hosts">
            {hosts.map((host) => {
              const feed = feedOf(host.id);
              return (
                <Stack.Toolbar.Menu key={host.id} title={host.displayName} accessibilityLabel={`Options for ${host.displayName}`}>
                  <Stack.Toolbar.MenuAction icon="terminal" onPress={() => feed?.newSession()}>New Session</Stack.Toolbar.MenuAction>
                  {feed?.sessionsOnly === true ? null : (
                    <Stack.Toolbar.MenuAction icon="folder.badge.plus" onPress={() => feed?.newTopic()}>New Topic</Stack.Toolbar.MenuAction>
                  )}
                  {feed?.hasTopics === true ? (
                    <Stack.Toolbar.MenuAction icon="envelope.open" onPress={() => feed.markAllRead()}>Mark All as Read</Stack.Toolbar.MenuAction>
                  ) : null}
                  <Stack.Toolbar.MenuAction icon="eye.slash" onPress={() => onHide(host.id, true)}>Hide</Stack.Toolbar.MenuAction>
                </Stack.Toolbar.Menu>
              );
            })}
            {hiddenHosts.map((host) => (
              <Stack.Toolbar.MenuAction key={host.id} icon="eye" onPress={() => onHide(host.id, false)}>{`Show ${host.displayName}`}</Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        )}
      </Stack.Toolbar>
    </>
  );
}
