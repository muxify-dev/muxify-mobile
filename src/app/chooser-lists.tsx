import { Stack, useLocalSearchParams } from 'expo-router';
import { Section, Text } from '@expo/ui/swift-ui';
import { font, foregroundColor } from '@expo/ui/swift-ui/modifiers';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ShownListsSections } from '@/components/shown-lists-sections';
import { CHOOSER_LIST_NAMES, hiddenChooserLists, moveChooserLists, switchChooserList } from '@/settings/settings';
import { SettingsPage } from '@/components/settings-page';
import { useChooserLists, useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import { findEnabledHost } from '@/storage/records';

/** The lists of the Title Sheet for one Host: which ones show, and in which order. */
export default function ChooserListsScreen() {
  const { hostId } = useLocalSearchParams<{ hostId: string }>();
  const chooserLists = useChooserLists(hostId);
  const { updateChooserLists, palette } = useSettings();
  const [hostName, setHostName] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void deviceHostStore().load().then((records) => {
      if (current) setHostName(findEnabledHost(records, hostId)?.displayName ?? null);
    });
    return () => {
      current = false;
    };
  }, [hostId]);
  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: hostName === null ? 'Chooser' : `${hostName} chooser` }} />
      <SettingsPage editMode>
        <Section
          header={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              {`These settings are for ${hostName ?? 'this Host'} only. Each Host keeps its own.`}
            </Text>
          }>
          {null}
        </Section>
        <ShownListsSections
          title="Title chooser"
          id="chooser"
          shown={chooserLists}
          hidden={hiddenChooserLists(chooserLists)}
          names={CHOOSER_LIST_NAMES}
          mustStay={() => chooserLists.length === 1}
          onShow={(list) => updateChooserLists(hostId, switchChooserList(chooserLists, list, true))}
          onHide={(list) => updateChooserLists(hostId, switchChooserList(chooserLists, list, false))}
          onMove={(sources, destination) => updateChooserLists(hostId, moveChooserLists(chooserLists, sources, destination))}
          footer={
            'A tap on the Session name at the top of the Terminal opens the title chooser. ' +
            'Each list here is a tab in it. The first tab opens first. Keep one list shown.'
          }
          palette={palette}
        />
      </SettingsPage>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
