import { useState, type ReactElement } from 'react';
import { StyleSheet } from 'react-native';

import { BottomSheet, Group, Host, RNHostView, ZStack } from '@expo/ui/swift-ui';
import {
  environment, frame, presentationBackground, presentationDetents, presentationDragIndicator, type PresentationDetent,
} from '@expo/ui/swift-ui/modifiers';

import { useSettings } from '@/settings/settings-context';

/**
 * A system sheet with a grabber and detents, around React Native content:
 * the Chat View's sheets, whose text inputs, lists and Banners are React
 * Native. It paints like the app's other sheets: the app's Appearance and
 * the system sheet colour of `SheetPalette`.
 *
 * The content mounts when the sheet opens and stays until the sheet is fully
 * gone, so the content must draw what it showed while the sheet slides away.
 */
export function ReactSheet({ isPresented, detents, opensAt, onClose, onDismissed, children }: {
  isPresented: boolean;
  detents: PresentationDetent[];
  /** The detent the sheet opens at. Without it, the sheet opens at the first of `detents`. */
  opensAt?: PresentationDetent;
  /** The user dragged the sheet away. */
  onClose: () => void;
  /** The sheet is gone from the screen. */
  onDismissed?: () => void;
  children: ReactElement;
}) {
  const { appearance, sheetPalette: palette } = useSettings();
  // The detent the user dragged to. It goes back as the selection, so a render
  // during the close does not move the sheet while UIKit dismisses it (#262).
  // It resets only when the sheet is gone, so the next open starts at `opensAt`.
  const [dragged, setDragged] = useState<PresentationDetent | null>(null);
  const options = opensAt === undefined ? undefined : { selection: dragged ?? opensAt, onSelectionChange: setDragged };
  return (
    <Host matchContents style={styles.host}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(presented) => {
          if (!presented) onClose();
        }}
        onDismiss={() => {
          setDragged(null);
          onDismissed?.();
        }}>
        <Group
          modifiers={[
            presentationDetents(detents, options),
            presentationDragIndicator('visible'),
            environment('colorScheme', appearance),
            presentationBackground(palette.sheet),
          ]}>
          <ZStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
            <RNHostView>{children}</RNHostView>
          </ZStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({ host: { position: 'absolute', width: 0, height: 0 } });
