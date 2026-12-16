import { Stack, useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  Button,
  Host,
  Image,
  LazyVStack,
  ScrollView,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  buttonStyle,
  controlSize,
  environment,
  font,
  foregroundColor,
  frame,
  ignoreSafeArea,
  multilineTextAlignment,
  padding,
  scrollTargetLayout,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { coldStartRoute } from '@/browser/place-tab-route';
import { HeaderBand } from '@/components/header-band';
import { HomeHostSection } from '@/components/home-host-section';
import { NoticeLayer } from '@/components/notice-layer';
import { TabPicker } from '@/components/tab-picker';
import type { Appearance } from '@/constants/app-theme';
import { useSettings } from '@/settings/settings-context';
import { readDevHost } from '@/dev/dev-host';
import { placeOfLastPlace, placeToReconnect } from '@/domain/reconnect';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { deviceSettingsStore } from '@/settings/device-settings';
import { deviceHostStore } from '@/storage/device-store';
import { enabledHosts, type Host as HostRecord } from '@/storage/records';

/**
 * Whether this run of the app has looked for a Last Place yet. Module state
 * lives as long as the JavaScript does, so it is false only on a cold start: a
 * start from the background finds it true and stays where it was.
 */
let coldStartChecked = false;

export default function HomeScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { settings, update, appearance, palette, saveNotice } = useSettings();
  const [hosts, setHosts] = useState<HostRecord[] | null>(null);
  /** Hosts saved, on or off: tells "no Hosts yet" from "all of them are off". */
  const [savedCount, setSavedCount] = useState(0);
  /** What each Host's section says of its own actions, for the one NoticeLayer. */
  const [hostNotices, setHostNotices] = useState<Readonly<Record<string, readonly ScreenNotice[]>>>({});

  useEffect(() => {
    if (coldStartChecked) return;
    coldStartChecked = true;
    if (!navigation.isFocused()) return;
    void (async () => {
      const [saved, records] = await Promise.all([
        deviceSettingsStore().load(),
        deviceHostStore().load(),
      ]);
      const place = placeToReconnect(saved, records);
      if (!place || !navigation.isFocused()) return;
      // Pushed in the order Back walks them, so the Terminal Screen or the
      // Web View has the Host Screen and then Home under it, as if tapped to.
      router.push({ pathname: '/hosts/[id]', params: { id: place.hostId } });
      router.push(coldStartRoute(place, placeOfLastPlace(records, place)?.tab ?? null));
    })();
  }, [router, navigation]);

  const reload = useCallback(async () => {
    const records = await deviceHostStore().load();
    setHosts(enabledHosts(records));
    setSavedCount(records.hosts.length);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const setNotices = useCallback((hostId: string, notices: readonly ScreenNotice[]) => {
    setHostNotices((had) => {
      const before = had[hostId] ?? [];
      return before.length === notices.length && before.every((notice, at) => notice === notices[at]) ? had : { ...had, [hostId]: notices };
    });
  }, []);

  const view = settings.homeTab ?? 'board';
  const collapsedHosts = settings.collapsedHosts ?? [];
  const toggleCollapsed = (hostId: string) =>
    update({ collapsedHosts: collapsedHosts.includes(hostId) ? collapsedHosts.filter((id) => id !== hostId) : [...collapsedHosts, hostId] });

  const swiftUIColors = [
    // See settings.tsx: SwiftUI follows the phone, not the app.
    environment('colorScheme', appearance),
    background(palette.background),
    tint(palette.controlAccent),
  ];
  // A SwiftUI Host keeps an old top inset when it moves, so React Native puts
  // the content below the bar and each SwiftUI Host ignores its top inset.
  const noTopInset = ignoreSafeArea({ regions: 'container', edges: 'top' });

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Hosts' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="gearshape" accessibilityLabel="Settings" onPress={() => router.push('/settings')} />
      </Stack.Toolbar>

      {hosts === null ? null : hosts.length === 0 && savedCount > 0 ? (
        <AllOffState appearance={appearance} palette={palette} onOpenSettings={() => router.push('/settings')} />
      ) : hosts.length === 0 ? (
        <EmptyState
          appearance={appearance}
          palette={palette}
          onAddHost={() => router.push('/host-form')}
          onAddDevHost={() => void addDevHost(reload)}
        />
      ) : (
        <HeaderBand>
          <NoticeLayer notices={noticesOf(...hosts.flatMap((host) => hostNotices[host.id] ?? []), saveNotice)}>
            <TabPicker
              label="Home view"
              tabs={HOME_VIEWS}
              shown={view}
              onSelect={(next) => update({ homeTab: next })}
              modifiers={[...swiftUIColors, noTopInset]}
            />
            <View style={styles.fill}>
              <Host style={styles.fill} matchContents={false}>
                <VStack spacing={0} modifiers={[...swiftUIColors, noTopInset]}>
                  <ScrollView>
                    {/* Each Host's header and rows are direct children, each with an id: the anchor and "scroll to a Host" land on them. */}
                    <LazyVStack spacing={0} alignment="leading" modifiers={[scrollTargetLayout()]}>
                      {hosts.map((host) => (
                        <HomeHostSection
                          key={host.id}
                          host={host}
                          view={view}
                          collapsed={collapsedHosts.includes(host.id)}
                          onToggleCollapsed={() => toggleCollapsed(host.id)}
                          palette={palette}
                          onNotices={setNotices}
                        />
                      ))}
                    </LazyVStack>
                  </ScrollView>
                </VStack>
              </Host>
            </View>
          </NoticeLayer>
        </HeaderBand>
      )}
    </View>
  );
}

const HOME_VIEWS = ['board', 'sessions'] as const;

/** Hosts are saved and every one is turned off: where to turn one on. */
function AllOffState({
  appearance,
  palette,
  onOpenSettings,
}: {
  appearance: 'light' | 'dark';
  palette: Appearance;
  onOpenSettings: () => void;
}) {
  return (
    <Host style={styles.fill} matchContents={false}>
      <VStack
        spacing={0}
        modifiers={[
          environment('colorScheme', appearance),
          frame({ maxWidth: 3000, maxHeight: 3000 }),
        ]}>
        <Spacer />
        <Image systemName="power" size={64} color={palette.secondaryLabel} />
        <Text modifiers={[font({ size: 22, weight: 'bold' }), padding({ top: 16, bottom: 6 })]}>
          All Hosts are off
        </Text>
        <Text
          modifiers={[
            font({ size: 17 }),
            foregroundColor(palette.secondaryLabel),
            multilineTextAlignment('center'),
            padding({ horizontal: 40, bottom: 24 }),
          ]}>
          Turn one on in Settings.
        </Text>
        <Button
          label="Settings"
          systemImage="gearshape"
          onPress={onOpenSettings}
          modifiers={[
            buttonStyle('glass'),
            controlSize('large'),
            font({ size: 17, weight: 'semibold' }),
            tint(palette.controlAccent),
            accessibilityLabel('Open Settings'),
          ]}
        />
        <Spacer />
        <Spacer modifiers={[frame({ height: 48 })]} />
      </VStack>
    </Host>
  );
}

/** Nothing saved yet: what this app is for, and the one thing to do about it. */
function EmptyState({
  appearance,
  palette,
  onAddHost,
  onAddDevHost,
}: {
  appearance: 'light' | 'dark';
  palette: Appearance;
  onAddHost: () => void;
  onAddDevHost: () => void;
}) {
  return (
    <Host style={styles.fill} matchContents={false}>
      <VStack
        spacing={0}
        modifiers={[
          environment('colorScheme', appearance),
          frame({ maxWidth: 3000, maxHeight: 3000 }),
        ]}>
        <Spacer />

        <Image systemName="server.rack" size={64} color={palette.secondaryLabel} />

        <Text
          modifiers={[font({ size: 22, weight: 'bold' }), padding({ top: 16, bottom: 6 })]}>
          No Hosts
        </Text>

        <Text
          modifiers={[
            font({ size: 17 }),
            foregroundColor(palette.secondaryLabel),
            multilineTextAlignment('center'),
            padding({ horizontal: 40, bottom: 24 }),
          ]}>
          Add an SSH Host to start using tmux Sessions from this phone.
        </Text>

        <Button
          label="Add Host"
          systemImage="plus"
          onPress={onAddHost}
          modifiers={[
            buttonStyle('glass'),
            // The system's own large control metrics, as remux has it: a pill
            // hand-padded to look right comes out three quarters the height of
            // one that asks for the size it wants.
            controlSize('large'),
            font({ size: 17, weight: 'semibold' }),
            tint(palette.controlAccent),
            accessibilityLabel('Add Host'),
          ]}
        />

        {readDevHost().ok ? (
          <Button
            label="Add dev Host from .env.local"
            onPress={onAddDevHost}
            modifiers={[
              buttonStyle('plain'),
              font({ size: 15 }),
              foregroundColor(palette.secondaryLabel),
              padding({ top: 16 }),
              accessibilityLabel('Add dev Host'),
            ]}
          />
        ) : null}

        <Spacer />
        {/* The stack of Spacers leaves the block a little above centre, which
            is where the eye expects it when the top bar is the only chrome. */}
        <Spacer modifiers={[frame({ height: 48 })]} />
      </VStack>
    </Host>
  );
}

/**
 * Saves the Host described by .env.local, so a development machine can be
 * reached without typing a private key into a phone. It writes an ordinary
 * record through the ordinary store — everything after this is the same code
 * any Host uses.
 */
async function addDevHost(reload: () => Promise<void>): Promise<void> {
  const config = readDevHost();
  if (!config.ok) return;
  await deviceHostStore().saveHost({
    host: { displayName: 'Dev Host', address: config.host.address, port: config.host.port },
    identity: { username: config.host.username, kind: 'privateKey' },
    credential: config.host.privateKeyPem,
  });
  await reload();
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
