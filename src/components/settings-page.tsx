import { Host } from '@expo/ui/swift-ui';
import { background, environment, scrollContentBackground, tint } from '@expo/ui/swift-ui/modifiers';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { NoticeForm } from '@/components/notice-form';
import { NoticeLayer } from '@/components/notice-layer';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { useSettings } from '@/settings/settings-context';

/**
 * The Form of a settings screen, in the app's palette, under the Event of a
 * failed save and the screen's own `notices`. `editMode` shows the order
 * handles of the rows that the user can move.
 */
export function SettingsPage({ notices = [], editMode = false, children }: {
  notices?: readonly ScreenNotice[];
  editMode?: boolean;
  children: ReactNode;
}) {
  const { appearance, palette, saveNotice } = useSettings();
  return (
    <NoticeLayer notices={noticesOf(saveNotice, ...notices)}>
      <Host style={styles.fill} matchContents={false}>
        <NoticeForm
          modifiers={[
            // Dark whatever the phone is set to: SwiftUI reads the system
            // appearance, not React Navigation's theme, so a phone in light
            // mode renders black labels on this dark ground.
            environment('colorScheme', appearance),
            ...(editMode ? [environment('editMode', 'active')] : []),
            // The Form paints its own grouped background, which is the system
            // grey; the app is darker than that everywhere else.
            scrollContentBackground('hidden'),
            background(palette.background),
            tint(palette.controlAccent),
          ]}>
          {children}
        </NoticeForm>
      </Host>
    </NoticeLayer>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
