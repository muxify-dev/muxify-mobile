import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { holds, type PendingAction } from '@/domain/pending-action';
import { useSettings } from '@/settings/settings-context';

interface SheetButton {
  label: string;
  onPress: () => void;
}

/**
 * A sheet whose form writes to the Host. You can always leave it (D2 B): Cancel
 * and swipe-down work while the write runs, and the write goes on in its Outbox
 * Lane, with its end as an Event once the sheet is gone. The one thing the write
 * holds is Save: while it runs or is unsure, Save is off, so a second tap sends
 * no second write (R6). A sheet gives its write here and sets none of this itself.
 */
export function SheetWrite({ action, title, cancel, save, children }: {
  action: PendingAction<unknown>;
  title: string;
  cancel: SheetButton & { accessibilityLabel?: string };
  /** The right button. `disabled` adds to the write's lock what the form itself needs. Absent: the sheet has none. */
  save?: SheetButton & { disabled?: boolean };
  children: ReactNode;
}) {
  const { palette } = useSettings();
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
          <Stack.Toolbar.Button variant="done" tintColor={palette.controlAccent} disabled={holds(action) || save.disabled === true} onPress={save.onPress}>
            {save.label}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {children}
    </>
  );
}
