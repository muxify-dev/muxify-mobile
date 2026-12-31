import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, List, Picker, Section, Text } from '@expo/ui/swift-ui';
import {
  deleteDisabled, disabled, font, foregroundColor, frame, listRowBackground, pickerStyle, tag,
} from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import {
  DEFAULT_QUICK_ACTIONS, QUICK_ACTION_CATALOG, quickActionLabel, quickActionSlots,
  type QuickAction, type QuickActionKey,
} from '@/lib/quick-actions';
import { confirmRestore, sameSlots } from '@/lib/confirm-restore';
import { emptied, moved } from '@/settings/settings';
import { SettingsPage } from '@/components/settings-page';
import { useSettings } from '@/settings/settings-context';

const POSITIONS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

/**
 * Chooses the four actions of the Quick Actions grid of the Control and the
 * Command key. Edit in the bar shows the drag handles. A swipe on a position,
 * or its minus in Edit, empties it: the grid has four positions always, so
 * there is no ＋.
 */
export default function QuickActionsScreen() {
  const { settings, update, palette } = useSettings();
  const [key, setKey] = useState<QuickActionKey>('ctrl');
  const menus = settings.quickActions ?? DEFAULT_QUICK_ACTIONS;
  const slots = menus[key];
  const save = (items: readonly (QuickAction | null)[]) =>
    update({ quickActions: { ...menus, [key]: quickActionSlots(key, items) } });
  const row = [listRowBackground(palette.rowSurface)];
  const changed = !sameSlots(slots, DEFAULT_QUICK_ACTIONS[key]);
  const [editing, setEditing] = useState(false);

  return (
    <View style={styles.fill}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant={editing ? 'done' : 'plain'}
          tintColor={palette.controlAccent}
          onPress={() => setEditing((was) => !was)}>
          {editing ? 'Done' : 'Edit'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <SettingsPage editMode={editing}>
        <Section modifiers={row}>
          <Picker label="Key" selection={key} onSelectionChange={(value) => {
            if (value === 'ctrl' || value === 'cmd') setKey(value);
          }} modifiers={[pickerStyle('segmented')]}>
            <Text modifiers={[tag('ctrl')]}>Control</Text>
            <Text modifiers={[tag('cmd')]}>Command</Text>
          </Picker>
        </Section>
        <Section
          header={<SectionHeader palette={palette}>Grid positions</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Tap Edit to drag the actions into a new order. Swipe a position to empty it. An empty position stays
              empty in the grid.
            </Text>
          }
          modifiers={row}>
          <List.ForEach
            data={slots}
            keyExtractor={(action, index) => action ?? `empty-${index}`}
            recycling={false}
            onMove={(sources, destination) => save(moved(slots, sources, destination))}
            onDelete={(indices) => save(emptied(slots, indices))}>
            {({ item: action, index }) => {
              const choices = QUICK_ACTION_CATALOG[key].filter((item) => item === action || !slots.includes(item));
              return (
                <Picker
                  label={POSITIONS[index]}
                  selection={action ?? 'empty'}
                  onSelectionChange={(value) => {
                    const selected = choices.find((item) => item === value);
                    if (selected || value === 'empty') {
                      save(slots.map((other, at) => at === index ? selected ?? null : other));
                    }
                  }}
                  modifiers={[pickerStyle('menu'), deleteDisabled(action === null)]}>
                  <Text modifiers={[tag('empty')]}>Empty</Text>
                  {choices.map((item) => {
                    const { title, chord } = quickActionLabel(item, settings.keyboardShortcuts);
                    return <Text key={item} modifiers={[tag(item)]}>{`${title} · ${chord}`}</Text>;
                  })}
                </Picker>
              );
            }}
          </List.ForEach>
        </Section>
        <Section modifiers={row}>
          <Button
            label="Restore defaults"
            role="destructive"
            onPress={() =>
              confirmRestore(`Restore the default ${key === 'ctrl' ? 'Control' : 'Command'} grid?`, () =>
                save(DEFAULT_QUICK_ACTIONS[key]),
              )
            }
            modifiers={[
              frame({ maxWidth: 3000, alignment: 'leading' }),
              foregroundColor(changed ? palette.destructive : palette.secondaryLabel),
              disabled(!changed),
            ]}
          />
        </Section>
      </SettingsPage>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
