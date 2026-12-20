import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Form, Host, HStack, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  accessibilityValue,
  background,
  environment,
  font,
  foregroundColor,
  listRowBackground,
  scrollContentBackground,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import { enabledHosts, hostAddressLine, type Host as HostRecord } from '@/storage/records';

/** What Home's ＋ asks the Host for: a new Topic, or a new Session at one of its folders. */
export type ChooseHostThen = 'new-topic' | 'folder';

/**
 * The first step of Home's ＋ and of ⌘N, on a phone with more than one Host:
 * which Host the new Topic or Session goes on. The Hosts are the ones turned
 * on, in the Settings order. A pick of New Topic goes on to its sheet, in
 * this sheet's place; a pick of New Session at a folder goes back to Home,
 * whose Go to then lists that Host's folders.
 */
export default function ChooseHostScreen() {
  const router = useRouter();
  const { then } = useLocalSearchParams<{ then: ChooseHostThen }>();
  const { appearance, palette } = useSettings();
  const [hosts, setHosts] = useState<HostRecord[]>([]);
  useEffect(() => {
    let current = true;
    void deviceHostStore().load().then((records) => {
      if (current) setHosts(enabledHosts(records));
    });
    return () => {
      current = false;
    };
  }, []);

  const pick = (host: HostRecord) => {
    if (then === 'folder') router.dismissTo({ pathname: '/', params: { folderHost: host.id } });
    else router.replace({ pathname: '/new-topic', params: { hostId: host.id } });
  };

  return (
    <View style={styles.fill}>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button tintColor={palette.controlAccent} accessibilityLabel="Cancel" onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={styles.fill} matchContents={false}>
        <Form
          modifiers={[
            environment('colorScheme', appearance),
            scrollContentBackground('hidden'),
            background(palette.background),
            tint(palette.controlAccent),
          ]}>
          <Section modifiers={[listRowBackground(palette.rowSurface)]}>
            {hosts.map((host) => {
              const address = hostAddressLine(host);
              return (
                <Button
                  key={host.id}
                  onPress={() => pick(host)}
                  modifiers={[accessibilityLabel(`On ${host.displayName}`), accessibilityValue(address)]}>
                  {/* The name in the label colour and the address under it, as a picker's row is:
                      the Form's tint would draw a bare label as a blue link. */}
                  <HStack>
                    <VStack alignment="leading" spacing={3}>
                      <Text modifiers={[foregroundColor(palette.toolbarTint)]}>{host.displayName}</Text>
                      <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.secondaryLabel)]}>
                        {address}
                      </Text>
                    </VStack>
                    <Spacer />
                  </HStack>
                </Button>
              );
            })}
          </Section>
        </Form>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
