import type { ComponentProps } from 'react';

import { Host, Picker, Text, VStack } from '@expo/ui/swift-ui';
import { accessibilityLabel, padding, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';

import type { HostScreenTab } from '@/domain/host-screen';

const TAB_NAMES: Record<HostScreenTab, string> = { board: 'Board', sessions: 'Sessions' };

/** The segmented control of the Board and Sessions tabs. A Banner floats over it (ADR 0071). */
export function TabPicker({ tabs, shown, onSelect, label, modifiers }: {
  tabs: readonly HostScreenTab[];
  shown: HostScreenTab;
  onSelect: (tab: HostScreenTab) => void;
  /** What the control is called to VoiceOver and to a test. */
  label: string;
  modifiers: ComponentProps<typeof VStack>['modifiers'];
}) {
  return (
    <Host matchContents={{ vertical: true }}>
      <VStack modifiers={modifiers}>
        <Picker
          selection={shown}
          onSelectionChange={onSelect}
          modifiers={[pickerStyle('segmented'), accessibilityLabel(label), padding({ horizontal: 16, vertical: 8 })]}>
          {tabs.map((each) => <Text key={each} modifiers={[tag(each)]}>{TAB_NAMES[each]}</Text>)}
        </Picker>
      </VStack>
    </Host>
  );
}
