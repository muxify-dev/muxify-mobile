import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { ContentUnavailableView, Host } from '@expo/ui/swift-ui';

import { NoticeLayer } from '@/components/notice-layer';
import { useRaisedNotices } from '@/hooks/use-raised-notices';
import { lastEntries, newestFirst } from '@/diagnostics/log';
import { openSavedLog, readSavedLogs, type LogSource } from '@/diagnostics/saved-logs';
import { useSettings } from '@/settings/settings-context';

/** About the last few minutes of use: enough for one reproduced problem, short enough to paste. */
const RECENT_ENTRIES = 500;

const PAGE_PADDING = 16;

/**
 * The page of one Log, pushed from Settings › Logs: its whole text, which the
 * user can select, and Copy log in the bar. A launch of the app also offers
 * its last entries only, from the menu next to Copy log.
 *
 * The text stays React Native text: a launch's Log is thousands of lines, and
 * a SwiftUI Text of that size lays out slowly.
 */
export default function LogScreen() {
  const { palette } = useSettings();
  const { raise, notices } = useRaisedNotices('log');
  const params = useLocalSearchParams<{ source: LogSource; id: string }>();
  // Read once: the current launch keeps writing, and the page shows the Log
  // as it was when the row was tapped.
  const [log] = useState(() => openSavedLog(readSavedLogs(), params.source, params.id));
  const app = log?.source === 'app';
  const copy = (text: string) => {
    void Clipboard.setStringAsync(text).then(
      () => raise.tell('Log copied'),
      () => raise.tell('Could not copy log'),
    );
  };

  if (log === null) {
    return (
      <View style={styles.fill}>
        <Stack.Screen options={{ title: 'Log' }} />
        <Host style={styles.fill} matchContents={false}>
          <ContentUnavailableView title="Log Not Found" systemImage="doc.text.magnifyingglass"
            description="This Log is no longer on this phone." />
        </Host>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: log.title }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More" tintColor={palette.controlAccent} hidden={!app}>
          <Stack.Toolbar.MenuAction icon="doc.on.doc" onPress={() => copy(lastEntries(log.text, RECENT_ENTRIES))}>
            {`Copy last ${RECENT_ENTRIES} entries`}
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button icon="doc.on.doc" accessibilityLabel="Copy log" tintColor={palette.controlAccent}
          onPress={() => copy(log.text)} />
      </Stack.Toolbar>
      <NoticeLayer notices={notices}>
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          {app ? (
            <Text style={[styles.note, { color: palette.secondaryLabel }]}>
              Newest entries first. A copy keeps the order in which they happened.
            </Text>
          ) : null}
          <Text selectable style={[styles.body, { color: palette.toolbarTint }]}>
            {app ? newestFirst(log.text) : log.text}
          </Text>
        </ScrollView>
      </NoticeLayer>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: PAGE_PADDING, gap: 12 },
  note: { fontSize: 13 },
  body: { fontFamily: 'Menlo', fontSize: 12 },
});
