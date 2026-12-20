import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, LabeledContent, List, Picker, Section, Text } from '@expo/ui/swift-ui';
import { deleteDisabled, listRowBackground, pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import {
  DEFAULT_GRIP_ACTIONS, DEFAULT_GRIP_QUICK_TILES, DESTINATIONS_ACTION, GRIP_ACTION_IDS, GRIP_ACTIONS, gripActionSlots, gripQuickTiles,
  QUICK_TILE_CHOICES, type GripActionId, type RunnableGripAction,
} from '@/lib/grip-actions';
import { emptied, moved } from '@/settings/settings';
import { SettingsPage } from '@/components/settings-page';
import { useSettings } from '@/settings/settings-context';

const POSITIONS = ["11 o'clock", "10 o'clock", "9 o'clock"];
const TILE_POSITIONS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

/**
 * Chooses the three Grip actions of the Fan beside Destinations, and the four
 * tiles of the Quick actions grid, as Quick Actions chooses a Key Row's.
 *
 * Edit in the bar shows the drag handles of both lists. A swipe on a slot, or
 * its minus in Edit, empties it: the number of slots is fixed, so nothing is
 * added or removed, and there is no ＋.
 */
export default function GripActionsScreen() {
  const { settings, update, palette } = useSettings();
  const slots = settings.gripActions ?? DEFAULT_GRIP_ACTIONS;
  const save = (items: readonly (GripActionId | null)[]) => update({ gripActions: gripActionSlots(items) });
  const tiles = settings.gripQuickTiles ?? DEFAULT_GRIP_QUICK_TILES;
  const saveTiles = (items: readonly (RunnableGripAction | null)[]) => update({ gripQuickTiles: gripQuickTiles(items) });
  const row = [listRowBackground(palette.rowSurface)];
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
        <Section
          header={<SectionHeader palette={palette}>Fan slots</SectionHeader>}
          footer={
            <Text>
              Hold the button at the right edge, slide to a slot and lift to run its action. Straight up is
              always Destinations. Tap Edit to drag the others into a new order. Swipe a slot to empty it. An
              empty slot stays empty.
            </Text>
          }
          modifiers={row}>
          <LabeledContent label="12 o'clock">
            <Text>{DESTINATIONS_ACTION.title}</Text>
          </LabeledContent>
          <List.ForEach
            onMove={(sources, destination) => save(moved(slots, sources, destination))}
            onDelete={(indices) => save(emptied(slots, indices))}>
            {slots.map((action, index) => {
              const choices = GRIP_ACTION_IDS.filter((item) => item === action || !slots.includes(item));
              return (
                <Picker
                  key={action ?? `empty-${index}`}
                  label={POSITIONS[index]}
                  selection={action ?? 'empty'}
                  onSelectionChange={(value) => {
                    const selected = choices.find((item) => item === value);
                    if (selected || value === 'empty') {
                      save(slots.map((other, at) => (at === index ? selected ?? null : other)));
                    }
                  }}
                  modifiers={[pickerStyle('menu'), deleteDisabled(action === null)]}>
                  <Text modifiers={[tag('empty')]}>Empty</Text>
                  {choices.map((item) => (
                    <Text key={item} modifiers={[tag(item)]}>{GRIP_ACTIONS[item].title}</Text>
                  ))}
                </Picker>
              );
            })}
          </List.ForEach>
        </Section>
        <Section modifiers={row}>
          <Button label="Restore defaults" onPress={() => save(DEFAULT_GRIP_ACTIONS)} />
        </Section>
        <Section
          header={<SectionHeader palette={palette}>Quick actions</SectionHeader>}
          footer={
            <Text>
              Slide to the Quick actions slot and a grid of these four tiles opens under your finger. Slide to a
              tile and lift to run it. Lift outside the grid to run nothing, or slide back to the button to see the
              Fan again. Tap Edit to drag the tiles into a new order. Swipe a tile to empty it. An empty tile stays
              empty.
            </Text>
          }
          modifiers={row}>
          <List.ForEach
            onMove={(sources, destination) => saveTiles(moved(tiles, sources, destination))}
            onDelete={(indices) => saveTiles(emptied(tiles, indices))}>
            {tiles.map((action, index) => {
              const choices = QUICK_TILE_CHOICES.filter((item) => item === action || !tiles.includes(item));
              return (
                <Picker
                  key={action ?? `empty-tile-${index}`}
                  label={TILE_POSITIONS[index]}
                  selection={action ?? 'empty'}
                  onSelectionChange={(value) => {
                    const selected = choices.find((item) => item === value);
                    if (selected || value === 'empty') {
                      saveTiles(tiles.map((other, at) => (at === index ? selected ?? null : other)));
                    }
                  }}
                  modifiers={[pickerStyle('menu'), deleteDisabled(action === null)]}>
                  <Text modifiers={[tag('empty')]}>Empty</Text>
                  {choices.map((item) => (
                    <Text key={item} modifiers={[tag(item)]}>{GRIP_ACTIONS[item].title}</Text>
                  ))}
                </Picker>
              );
            })}
          </List.ForEach>
        </Section>
        <Section modifiers={row}>
          <Button label="Restore Quick actions" onPress={() => update({ gripQuickTiles: undefined })} />
        </Section>
      </SettingsPage>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
