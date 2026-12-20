import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { Section, Text } from '@expo/ui/swift-ui';
import { font, foregroundColor, listRowBackground } from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import { PushRow } from '@/components/push-row';
import type { Appearance } from '@/constants/app-theme';
import { CHOOSER_LIST_NAMES, chooserListsFor } from '@/settings/settings';
import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import { enabledHosts, type Host } from '@/storage/records';

/**
 * The Settings section for the Title Sheet's lists: one row for each Host,
 * which names the lists it shows and opens them to change. Each Host keeps its
 * own lists, so the row is per Host and not one switch for all.
 *
 * Re-reads on focus, as the Hosts section does, so a Host just added or
 * renamed shows here too. With no Host, the footer says so in place of rows.
 */
export function TitleChooserSection({ palette }: { palette: Appearance }) {
  const router = useRouter();
  const { settings } = useSettings();
  // Null until the first read, so the no-Host footer does not show for a moment on a phone with Hosts.
  const [hosts, setHosts] = useState<Host[] | null>(null);
  useFocusEffect(
    useCallback(() => {
      let current = true;
      void deviceHostStore().load().then((records) => {
        if (current) setHosts(enabledHosts(records));
      });
      return () => {
        current = false;
      };
    }, []),
  );
  if (hosts === null) return null;
  return (
    <Section
      header={<SectionHeader palette={palette}>Title chooser</SectionHeader>}
      footer={
        <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
          {'A tap on the Session name at the top of the Terminal opens the title chooser. Each Host has its own ' +
            'lists in it.' +
            (hosts.length === 0 ? ' Add a Host or turn one on in Hosts to choose its lists.' : '')}
        </Text>
      }
      modifiers={[listRowBackground(palette.rowSurface)]}>
      {hosts.map((host) => {
        const lists = chooserListsFor(settings, host.id).map((list) => CHOOSER_LIST_NAMES[list]).join(', ');
        return (
          <PushRow
            key={host.id}
            title={host.displayName}
            subtitle={lists}
            label={`${host.displayName} chooser`}
            systemImage="list.bullet"
            palette={palette}
            onPress={() => router.push({ pathname: '/chooser-lists', params: { hostId: host.id } })}
          />
        );
      })}
    </Section>
  );
}
