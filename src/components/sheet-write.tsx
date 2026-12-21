import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { holds, runs, type PendingAction } from '@/domain/pending-action';
import { useSettings } from '@/settings/settings-context';

interface SheetButton {
  label: string;
  onPress: () => void;
}

/**
 * A sheet whose form writes to the Host. It holds the lock that the write puts
 * on the sheet, in one place: while the write runs, swipe-down and Cancel are
 * off; while it runs or is unsure, Save is off (R6). A sheet gives its write
 * here and sets none of these itself, so a lint rule fails any that does.
 */
export function SheetWrite({ action, title, cancel, save, children }: {
  action: PendingAction<unknown>;
  title: string;
  cancel: SheetButton & { accessibilityLabel?: string; /** Go to leaves Cancel on while it runs. */ staysOn?: boolean };
  /** The right button. `disabled` adds to the write's lock what the form itself needs. Absent: the sheet has none. */
  save?: SheetButton & { disabled?: boolean };
  children: ReactNode;
}) {
  const { palette } = useSettings();
  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !runs(action) }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          tintColor={palette.controlAccent}
          accessibilityLabel={cancel.accessibilityLabel}
          disabled={cancel.staysOn ? undefined : runs(action)}
          onPress={cancel.onPress}>
          {cancel.label}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      {save ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button variant="done" tintColor={palette.controlAccent} disabled={holds(action) || save.disabled === true} onPress={save.onPress}>
            {save.label}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {children}
    </>
  );
}
