import { Stack } from 'expo-router';
import { Fragment, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button, LabeledContent, Section, Text } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundColor,
  frame,
  listRowBackground,
  monospacedDigit,
} from '@expo/ui/swift-ui/modifiers';

import { FieldError } from '@/components/field-error';
import { SectionHeader } from '@/components/section-header';
import { TAPPABLE_ROW } from '@/components/tappable-row';
import { KeyRecorder } from '@/keyboard/key-commands';
import {
  chordFor,
  chordLabel,
  KEYBOARD_ACTION_TITLES,
  KEYBOARD_ACTIONS,
  LIST_KEY_TITLES,
  LIST_KEYS,
  listKeyLabel,
  rebind,
  type KeyboardAction,
  type RecordedKey,
} from '@/keyboard/keyboard-shortcuts';
import { SettingsPage } from '@/components/settings-page';
import { useSettings } from '@/settings/settings-context';

/**
 * The Keyboard Shortcuts, each with its key. A tap on a row waits for the
 * next key pressed on a hardware keyboard and gives it to that action. A key
 * that the row cannot take shows why in red under that row.
 */
export default function KeyboardShortcutsScreen() {
  const { settings, update, palette } = useSettings();
  const [recording, setRecording] = useState<KeyboardAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const shortcuts = settings.keyboardShortcuts;

  const record = (key: RecordedKey) => {
    if (recording === null) return;
    const result = rebind(shortcuts, recording, key);
    if (result.kind === 'no-command') {
      setProblem('A Keyboard Shortcut needs ⌘. Without it, the key would not reach the Pane.');
      return;
    }
    if (result.kind === 'taken') {
      setProblem(`${chordLabel(key)} is ${KEYBOARD_ACTION_TITLES[result.by]}.`);
      return;
    }
    update({ keyboardShortcuts: result.shortcuts });
    setRecording(null);
    setProblem(null);
  };

  const footer = recording === null
    ? 'Tap a shortcut, then press the new keys on the hardware keyboard. Escape cancels.'
    : `Press the keys for ${KEYBOARD_ACTION_TITLES[recording]}. Escape cancels.`;

  // Restoring the defaults discards every custom shortcut in this list.
  const restore = () =>
    Alert.alert('Restore the default Keyboard Shortcuts?', 'Your own choices in this list go.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Restore',
        style: 'destructive',
        onPress: () => {
          setRecording(null);
          setProblem(null);
          update({ keyboardShortcuts: undefined });
        },
      },
    ]);

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Keyboard Shortcuts' }} />
      <SettingsPage>
        <Section
          header={<SectionHeader palette={palette}>Hardware keyboard</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              {footer}
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          {KEYBOARD_ACTIONS.map((action) => {
            const listening = recording === action;
            const label = listening ? 'Press keys…' : chordLabel(chordFor(shortcuts, action));
            return (
              <Fragment key={action}>
                <Button
                  onPress={() => {
                    setProblem(null);
                    setRecording(listening ? null : action);
                  }}
                  modifiers={[
                    buttonStyle('plain'),
                    accessibilityLabel(`${KEYBOARD_ACTION_TITLES[action]}, ${label}`),
                  ]}>
                  <LabeledContent label={KEYBOARD_ACTION_TITLES[action]} modifiers={[TAPPABLE_ROW]}>
                    <Text
                      modifiers={[
                        monospacedDigit(),
                        foregroundColor(listening ? palette.controlAccent : palette.secondaryLabel),
                      ]}>
                      {label}
                    </Text>
                  </LabeledContent>
                </Button>
                {listening ? <FieldError error={problem ?? undefined} palette={palette} /> : null}
              </Fragment>
            );
          })}
        </Section>

        <Section
          header={<SectionHeader palette={palette}>In Go to and Add a Session</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              These keys work while the list has the keys. You cannot change them.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          {LIST_KEYS.map((key) => (
            <LabeledContent
              key={key}
              label={LIST_KEY_TITLES[key]}
              modifiers={[accessibilityLabel(`${LIST_KEY_TITLES[key]}, ${listKeyLabel(key)}`)]}>
              <Text modifiers={[monospacedDigit(), foregroundColor(palette.secondaryLabel)]}>{listKeyLabel(key)}</Text>
            </LabeledContent>
          ))}
        </Section>

        {shortcuts !== undefined && (
          <Section modifiers={[listRowBackground(palette.rowSurface)]}>
            <Button
              label="Restore defaults"
              role="destructive"
              onPress={restore}
              modifiers={[frame({ maxWidth: 3000, alignment: 'leading' }), foregroundColor(palette.destructive)]}
            />
          </Section>
        )}
      </SettingsPage>
      {/* After the Form, not before it: UIKit looks for the scroll view of a
          large title along the first subview of each level, and the
          recorder there hid the Form, so the title did not shrink and the
          rows went under it. */}
      <KeyRecorder
        style={styles.recorder}
        active={recording !== null}
        onRecord={({ nativeEvent }) => record(nativeEvent)}
        onCancel={() => {
          setRecording(null);
          setProblem(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  recorder: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
