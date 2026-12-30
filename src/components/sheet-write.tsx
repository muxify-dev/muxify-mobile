import { Stack } from 'expo-router';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { PlatformColor, Pressable, Text } from 'react-native';

import type { PendingAction } from '@/domain/pending-action';
import { saveButton } from '@/domain/save-button';
import { useSettings } from '@/settings/settings-context';

interface SheetButton {
  label: string;
  onPress: () => void;
}

/** Save owns the status. The fields and Cancel stay available. */
export function SheetWrite({ action, edited = false, onCheck, title, cancel, save, children }: {
  action: PendingAction<unknown>;
  edited?: boolean;
  onCheck?: () => void;
  title: string;
  cancel: SheetButton & { accessibilityLabel?: string };
  /** The right button. `disabled` adds to the write's lock what the form itself needs. Absent: the sheet has none. */
  save?: SheetButton & { disabled?: boolean };
  children: ReactNode;
}) {
  const { palette } = useSettings();
  const { says, enabled } = saveButton(action, edited);
  const checked = useRef(false);
  useLayoutEffect(() => {
    if (says === 'saving') checked.current = false;
    if (says === 'check' && !checked.current && onCheck) {
      checked.current = true;
      onCheck();
    }
  }, [says, onCheck]);
  const label = { save: save?.label, saving: 'Saving…', 'try-again': save?.label === 'Retry Attach' ? 'Retry Attach' : 'Try again', check: 'Check', checking: 'Checking…' }[says];
  const disabled = !enabled || (says === 'save' && save?.disabled === true);
  const color = !enabled ? PlatformColor('systemOrange') : says === 'save' ? palette.controlAccent : palette.destructive;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          tintColor={palette.controlAccent}
          accessibilityLabel={cancel.accessibilityLabel}
          onPress={cancel.onPress}>
          {cancel.label}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {save ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={label}
              style={{ width: save.label.length > 10 ? 136 : 104, height: 44, alignItems: 'center', justifyContent: 'center', opacity: enabled && disabled ? 0.4 : 1 }}
              disabled={disabled}
              onPress={says === 'check' ? onCheck : save.onPress}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color, fontSize: 17, fontWeight: '600' }}>{label}</Text>
            </Pressable>
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      ) : null}
      {children}
    </>
  );
}
