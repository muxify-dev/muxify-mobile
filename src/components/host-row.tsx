import { Picker, Section, Text } from '@expo/ui/swift-ui';
import { disabled, listRowBackground, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';
import type { Host } from '@/storage/records';

/**
 * The Host that a new Topic or Session goes on, as a row with a menu of the
 * Hosts (ADR 0112). It shows nothing while there is no other Host to pick.
 */
export function HostRow({ hosts, picked, onPick, locked = false, palette }: {
  hosts: readonly Pick<Host, 'id' | 'displayName'>[];
  picked: string;
  onPick: (hostId: string) => void;
  locked?: boolean;
  palette: Appearance;
}) {
  if (hosts.length < 2) return null;
  return (
    <Section modifiers={[listRowBackground(palette.rowSurface)]}>
      <Picker label="Host" selection={picked} onSelectionChange={onPick} modifiers={[pickerStyle('menu'), disabled(locked)]}>
        {hosts.map((host) => (
          <Text key={host.id} modifiers={[tag(host.id)]}>{host.displayName}</Text>
        ))}
      </Picker>
    </Section>
  );
}
