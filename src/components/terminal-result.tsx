import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import type { InlineNotice } from '@/domain/inline-notice';
import { NOTE_STAYS_MS, pickNotice, type ScreenNotice } from '@/domain/screen-notice';
import { systemClock } from '@/lib/clock';
import { useSettings } from '@/settings/settings-context';

import { ReactSheet } from './react-sheet';

type Result = Extract<ScreenNotice, { kind: 'event' }>;

export function resultLine(result: Result, review: () => void): InlineNotice {
  const { key, title, reason, at, close } = result;
  const input = key === 'held-keys' || key === 'switch-loss';
  const heading = input ? (result.code ? 'Message not sent' : title.includes('paste') ? 'Paste not sent' : 'Keys not sent') : title;
  const long = input || reason || title.length > 28 || close.actions.length > 1;
  const action = long ? { id: 'review', label: 'Review', onPress: review } : close.actions[0]
    ?? (close.by === 'x' ? { id: 'dismiss', label: '', onPress: close.onClose } : undefined);
  const text = action?.label ? heading + ' · ' + action.label : heading;
  return { kind: 'problem', key, text, at, more: { title, reason, actions: action ? [action] : [] } };
}

/** The decision always uses the current Pane and link. A replacement must be reviewed again. */
export function useTerminalResult(notices: ScreenNotice[], target: readonly [host: string | undefined, session: string | undefined, pane: string]) {
  const [opened, setOpened] = useState<string | null>(null);
  const now = systemClock.now();
  const result = pickNotice(notices, now);
  const id = result?.kind === 'event' ? JSON.stringify([target, result.key, result.at, result.title, result.reason]) : null;
  if (opened && opened !== id) setOpened(null);
  useEffect(() => {
    const timers = notices.flatMap((item) => {
      if (item.kind !== 'note') return [];
      return [systemClock.after(Math.max(0, item.at + NOTE_STAYS_MS - systemClock.now()), item.onGone)];
    });
    return () => timers.forEach(systemClock.cancel);
  }, [notices]);
  const line: InlineNotice | undefined = result?.kind === 'event' ? resultLine(result, () => setOpened(id))
    : result ? { kind: 'note', text: result.title } : undefined;
  return { line, result: opened !== null && opened === id && result?.kind === 'event' ? result : null, close: () => setOpened(null) };
}

export function TerminalResultSheet({ result, close, onDismissed }: {
  result: Result | null;
  close: () => void;
  /** The sheet is gone from the screen. */
  onDismissed?: () => void;
}) {
  const { sheetPalette: palette } = useSettings();
  const dismiss = result?.close.by === 'x' ? result.close.onClose : null;
  return (
    <ReactSheet isPresented={result !== null} detents={['medium', 'large']} onClose={close} onDismissed={onDismissed}>
      <ScrollView contentContainerStyle={{ padding: 20 }}>
        <Text selectable style={{ color: palette.primary, fontSize: 17 }}>{result?.title}</Text>
        {result?.reason ? <Text style={{ color: palette.secondary, marginTop: 12 }}>{result.reason}</Text> : null}
        <View style={{ marginTop: 16 }}>
          {result?.close.actions.map((action) => (
            <Pressable key={action.id} testID={action.testID} disabled={action.disabled} accessibilityRole="button"
              onPress={() => { close(); action.onPress(); }}>
              <Text style={{ lineHeight: 44, color: action.disabled ? palette.secondary : palette.accent }}>{action.label}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => { close(); dismiss?.(); }}>
            <Text style={{ lineHeight: 44, color: palette.accent }}>{dismiss ? 'Dismiss' : 'Cancel'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </ReactSheet>
  );
}
