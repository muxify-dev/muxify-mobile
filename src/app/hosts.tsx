import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Button,
  ContextMenu,
  HStack,
  Image,
  List,
  Section,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  accessibilityValue,
  buttonStyle,
  font,
  foregroundColor,
  frame,
  listRowBackground,
} from '@expo/ui/swift-ui/modifiers';

import { TAPPABLE_ROW } from '@/components/tappable-row';
import { SettingsPage } from '@/components/settings-page';
import { movedHostIds } from '@/domain/host-order';
import { useCopyLog } from '@/hooks/use-copy-log';
import { useDeleteHost } from '@/hooks/use-delete-host';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { useSetHostDisabled } from '@/hooks/use-set-host-disabled';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import type { Host } from '@/storage/records';

/**
 * Settings › Hosts: the saved Hosts in the order Home shows them in.
 *
 * A row has one tap, which opens the Host form. Edit in the bar shows the drag
 * handles and the delete controls, on this page only, and ＋ adds a Host. A
 * long press on a row has the rest: Show or Hide on Home, Turn On or Off, Copy
 * log and Delete Host.
 *
 * Re-reads on focus because the Host form writes through the store and this
 * page would otherwise show a Host that was just renamed under its old name.
 */
export default function HostsScreen() {
  const router = useRouter();
  const { palette } = useSettings();
  const { raise, notices } = useRaisedNotices('hosts');
  const copyLog = useCopyLog('Hosts', raise);
  const setHostDisabled = useSetHostDisabled();
  const deleteHost = useDeleteHost();
  const [hosts, setHosts] = useState<Host[]>([]);
  const [editing, setEditing] = useState(false);

  const reload = useCallback(async () => {
    setHosts((await deviceHostStore().load()).hosts);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const open = (host?: Host) =>
    router.push(host ? { pathname: '/host-form', params: { id: host.id } } : '/host-form');

  const move = (sources: number[], destination: number) => {
    const ids = movedHostIds(hosts, sources, destination);
    // Shown before it is saved, so the row does not jump back while the file
    // is written.
    setHosts(ids.flatMap((id) => hosts.find((host) => host.id === id) ?? []));
    void deviceHostStore().reorderHosts(ids).then(reload);
  };

  // The swipe and the minus of Edit have already drawn the row gone, so a
  // Cancel reads the list again to put it back.
  const confirmDelete = (host: Host | undefined) => {
    if (host) deleteHost(host, { cancelled: () => void reload(), deleted: () => void reload() });
  };

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Hosts' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant={editing ? 'done' : 'plain'}
          tintColor={palette.controlAccent}
          onPress={() => setEditing((was) => !was)}>
          {editing ? 'Done' : 'Edit'}
        </Stack.Toolbar.Button>
        <Stack.Toolbar.Button
          icon="plus"
          accessibilityLabel="Add Host"
          tintColor={palette.controlAccent}
          hidden={editing}
          onPress={() => open()}
        />
      </Stack.Toolbar>
      <SettingsPage notices={notices} editMode={editing}>
        <Section
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Home shows the Hosts in this order. A Host that is off stays here, and the app shows it
              nowhere else and never connects to it.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <List.ForEach onMove={move} onDelete={(at) => at.forEach((index) => confirmDelete(hosts[index]))}>
            {hosts.map((host) => {
              const state = hostStateWord(host);
              const address = hostAddressLine(host);
              const row = (
                <Button
                  onPress={() => open(host)}
                  modifiers={[
                    buttonStyle('plain'),
                    accessibilityLabel(host.displayName),
                    accessibilityValue(state === null ? address : `${state}, ${address}`),
                  ]}>
                  <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
                    {/* No line limit: at a large text size a long name or
                        address wraps, and is not cut. */}
                    <VStack spacing={2} alignment="leading">
                      <Text modifiers={[font({ textStyle: 'body' })]}>{host.displayName}</Text>
                      <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundColor(palette.secondaryLabel)]}>
                        {address}
                      </Text>
                    </VStack>
                    <Spacer />
                    {state === null ? null : (
                      <Text modifiers={[font({ textStyle: 'body' }), foregroundColor(palette.secondaryLabel)]}>
                        {state}
                      </Text>
                    )}
                    {editing ? null : (
                      <Image systemName="chevron.right" size={13} color={palette.chevron} />
                    )}
                  </HStack>
                </Button>
              );
              // No menu in Edit: a long press there is the drag of the row.
              return (
                <HStack key={host.id}>
                  {editing ? row : (
                    <ContextMenu>
                      <ContextMenu.Items>
                        {host.disabled === true ? null : (
                          <Button
                            label={host.hidden === true ? 'Show on Home' : 'Hide on Home'}
                            systemImage={host.hidden === true ? 'eye' : 'eye.slash'}
                            onPress={() => void deviceHostStore().setHostHidden(host.id, host.hidden !== true).then(reload)}
                          />
                        )}
                        <Button
                          label={host.disabled === true ? 'Turn On' : 'Turn Off'}
                          systemImage="power"
                          onPress={() => void setHostDisabled(host.id, host.disabled !== true).then(reload)}
                        />
                        <Button label="Copy log" systemImage="doc.on.clipboard" onPress={copyLog} />
                        <Button
                          label="Delete Host"
                          systemImage="trash"
                          role="destructive"
                          onPress={() => confirmDelete(host)}
                        />
                      </ContextMenu.Items>
                      <ContextMenu.Trigger>{row}</ContextMenu.Trigger>
                    </ContextMenu>
                  )}
                </HStack>
              );
            })}
          </List.ForEach>
        </Section>
      </SettingsPage>
    </View>
  );
}

/** The grey word at the end of a Host's row: Off wins over Hidden, because an off Host is on no screen at all. */
function hostStateWord(host: Host): 'Off' | 'Hidden' | null {
  if (host.disabled === true) return 'Off';
  return host.hidden === true ? 'Hidden' : null;
}

/** The address under the name. The port shows only when it is not the SSH default. */
function hostAddressLine(host: Host): string {
  return host.port === 22 ? host.address : `${host.address}:${host.port}`;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
