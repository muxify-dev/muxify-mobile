import { Button } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, controlSize, font, padding, tint } from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';
import { waitingText } from '@/domain/order-wait';
import { useWaiting } from '@/hooks/use-touch-hold';
import type { Host as HostRecord } from '@/storage/records';

/**
 * The order changes that wait, as a small pill over the top of Home's list
 * (ADR 0083): "{Host} · N changes · Show". It is an overlay of the scroll view,
 * not a row in it, so it shows when the user has scrolled down, and it moves
 * no row when it comes or goes. A tap applies all the waiting changes.
 */
export function OrderWaitPill({ hosts, palette }: { hosts: readonly HostRecord[]; palette: Appearance }) {
  const { waiting, show } = useWaiting();
  if (waiting === null) return null;
  const names = hosts.filter((host) => waiting.hosts.includes(host.id)).map((host) => host.displayName);
  if (names.length === 0) return null;
  const { count } = waiting;
  return (
    <Button
      label={`${waitingText(names, count)} · Show`}
      onPress={show}
      modifiers={[
        buttonStyle('glass'),
        controlSize('small'),
        font({ size: 13, weight: 'semibold' }),
        tint(palette.controlAccent),
        padding({ top: 8 }),
        accessibilityLabel(`Show ${count} ${count === 1 ? 'change' : 'changes'} from ${names.join(', ')}`),
      ]}
    />
  );
}
