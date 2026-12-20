import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { Button, HStack, Image, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundColor,
  frame,
  lineLimit,
  listRowBackground,
  truncationMode,
} from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import { TAPPABLE_ROW } from '@/components/tappable-row';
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
 * renamed shows here too.
 */
export function TitleChooserSection({ palette }: { palette: Appearance }) {
  const router = useRouter();
  const { settings } = useSettings();
  const [hosts, setHosts] = useState<Host[]>([]);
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
  if (hosts.length === 0) return null;
  return (
    <Section
      header={<SectionHeader palette={palette}>Title chooser</SectionHeader>}
      footer={
        <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
          A tap on the Session name at the top of the Terminal opens the title chooser. Each Host
          has its own lists in it.
        </Text>
      }
      modifiers={[listRowBackground(palette.rowSurface)]}>
      {hosts.map((host) => {
        const lists = chooserListsFor(settings, host.id).map((list) => CHOOSER_LIST_NAMES[list]).join(', ');
        return (
          <Button
            key={host.id}
            onPress={() => router.push({ pathname: '/chooser-lists', params: { hostId: host.id } })}
            modifiers={[buttonStyle('plain'), accessibilityLabel(`${host.displayName} chooser`)]}>
            <HStack spacing={12} modifiers={[frame({ maxWidth: 3000 }), TAPPABLE_ROW]}>
              <Image systemName="list.bullet" size={20} color={palette.rowIcon} />
              <VStack spacing={2} alignment="leading">
                <Text modifiers={[font({ textStyle: 'body' }), lineLimit(1), truncationMode('tail')]}>{host.displayName}</Text>
                <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel), lineLimit(1), truncationMode('tail')]}>
                  {lists}
                </Text>
              </VStack>
              <Spacer />
            </HStack>
          </Button>
        );
      })}
    </Section>
  );
}
