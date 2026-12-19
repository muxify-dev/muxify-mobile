import { Stack } from 'expo-router';

import type { HostFeedState } from '@/components/home-host-feed';
import { statusButtonHint, statusButtonSymbol, statusItemText } from '@/domain/host-status';
import { showWaitingText } from '@/domain/order-wait';
import { useWaiting } from '@/hooks/use-touch-hold';
import type { Host as HostRecord } from '@/storage/records';

/**
 * Home's bar: a status button, only while a Host is not live or works or an
 * order change waits, and the ⋯ menu. The button's menu lists each such Host's
 * state with its Try again (ADR 0087), also a Host that has no card on screen,
 * and Show for the order changes that wait, which the button's badge counts
 * (ADR 0088). It is in the bar, so it moves no row.
 *
 * The ⋯ menu: one submenu for each Host with its own items, and Show for
 * each Host that is hidden. A hidden Host shows no cards and holds no
 * Connection.
 *
 * While a card moves, Cancel takes the place of the ⋯ menu, and the status
 * button stays, so a Host's state and the waiting changes are in reach.
 */
export function HostsMenu({ feeds, hosts, hiddenHosts, onHide, onCancelMove = null }: {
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
  return (
    <Stack.Toolbar placement="right">
      {statuses.length === 0 && !shown ? null : (
        <Stack.Toolbar.Menu icon={statusButtonSymbol(statuses)} accessibilityLabel="Host status" accessibilityHint={statusButtonHint(statuses, shown ? waiting.count : 0)}>
          {shown ? <Stack.Toolbar.Badge>{String(waiting.count)}</Stack.Toolbar.Badge> : null}
          {shown ? <Stack.Toolbar.MenuAction icon="arrow.up.arrow.down" onPress={show}>{showWaitingText(waitingNames, waiting.count)}</Stack.Toolbar.MenuAction> : null}
          {statuses.map((status) => (
            <Stack.Toolbar.MenuAction
              key={status.hostId}
              icon={status.tryAgain ? 'arrow.clockwise' : undefined}
              disabled={!status.tryAgain}
              onPress={() => feedOf(status.hostId)?.retry()}>
              {statusItemText(status)}
            </Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
      )}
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
  );
}
