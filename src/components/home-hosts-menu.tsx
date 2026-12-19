import { Stack } from 'expo-router';

import type { HostFeedState } from '@/components/home-host-feed';
import type { Host as HostRecord } from '@/storage/records';

/**
 * Home's ⋯ menu: one submenu for each Host with its own items, and Show for
 * each Host that is hidden. A hidden Host shows no cards and holds no
 * Connection.
 */
export function HostsMenu({ feeds, hosts, hiddenHosts, onHide }: {
  feeds: readonly HostFeedState[];
  hosts: readonly HostRecord[];
  hiddenHosts: readonly HostRecord[];
  onHide: (hostId: string, hidden: boolean) => void;
}) {
  const feedOf = (hostId: string) => feeds.find((feed) => feed.host.id === hostId);
  return (
    <Stack.Toolbar placement="right">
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
    </Stack.Toolbar>
  );
}
