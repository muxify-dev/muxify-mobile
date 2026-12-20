import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ContentUnavailableView, Label, Section, Text } from '@expo/ui/swift-ui';
import { font, foregroundColor, listRowBackground } from '@expo/ui/swift-ui/modifiers';

import { PushRow } from '@/components/push-row';
import { SectionHeader } from '@/components/section-header';
import { SettingsPage } from '@/components/settings-page';
import { launchTitle, readSavedLogs, reportTitle, type LogSource } from '@/diagnostics/saved-logs';
import { useSettings } from '@/settings/settings-context';

/**
 * Settings › Logs: the saved launches of the app and the iOS reports, as an
 * inset grouped list. A row pushes the Log's own page, which shows the whole
 * text and copies it. A pull down reads the list again.
 */
export default function LogsScreen() {
  const router = useRouter();
  const { palette } = useSettings();
  const [logs, setLogs] = useState(readSavedLogs);
  const { launches, unavailable, native } = logs;
  const open = (source: LogSource, id: string) => router.push({ pathname: '/log', params: { source, id } });
  const footnote = [font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)];

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Logs' }} />
      <SettingsPage onRefresh={async () => setLogs(readSavedLogs())}>
        <Section
          header={<SectionHeader palette={palette}>App logs</SectionHeader>}
          footer={
            <Text modifiers={footnote}>
              Logs stay on this phone until you copy them. Saved launches can include force quits and system
              stops. They do not confirm a crash.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          {unavailable ? (
            <Label title="Saved logs unavailable. Some recent events may be missing." systemImage="exclamationmark.triangle" />
          ) : null}
          {launches.map((launch) => {
            const title = launchTitle(launch, logs);
            const started = new Date(launch.startedAt).toLocaleString();
            // An older launch has its time in the title already.
            const subtitle = title.startsWith('Launch ') ? launch.app : `${started} · ${launch.app}`;
            return (
              <PushRow key={launch.id} title={title} subtitle={subtitle} palette={palette}
                onPress={() => open('app', launch.id)} />
            );
          })}
        </Section>
        <Section
          header={<SectionHeader palette={palette} label="iOS crash reports">iOS crash reports</SectionHeader>}
          footer={
            <Text modifiers={footnote}>
              iOS supplies diagnostic reports after some crashes and hangs. Reports may arrive later. An empty
              list does not mean the app did not crash.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          {native.error ? <Label title={native.error} systemImage="exclamationmark.triangle" /> : null}
          {!native.available ? (
            <ContentUnavailableView title="No iOS Reports" systemImage="doc.text.magnifyingglass"
              description="iOS reports are not available in this build." />
          ) : native.reports.length === 0 ? (
            <ContentUnavailableView title="No iOS Reports" systemImage="doc.text.magnifyingglass"
              description="No iOS reports received yet." />
          ) : null}
          {native.reports.map((report) => (
            <PushRow key={report.id} title={reportTitle(report)} palette={palette} onPress={() => open('ios', report.id)} />
          ))}
        </Section>
      </SettingsPage>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
