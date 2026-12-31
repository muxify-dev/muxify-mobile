import { Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, LabeledContent, List, Picker, Section, Text } from '@expo/ui/swift-ui';
import {
  deleteDisabled, disabled, font, foregroundColor, frame, listRowBackground, pickerStyle, tag,
} from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import {
  DEFAULT_GRIP_ACTIONS, DEFAULT_GRIP_QUICK_TILES, DESTINATIONS_ACTION, GRIP_ACTION_IDS, GRIP_ACTIONS, gripActionSlots, gripQuickTiles,
  QUICK_TILE_CHOICES, type GripActionId, type RunnableGripAction,
} from '@/lib/grip-actions';
import { confirmRestore, sameSlots } from '@/lib/confirm-restore';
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
  const footnote = [font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)];
  const restoreRow = (changed: boolean) => [
    frame({ maxWidth: 3000, alignment: 'leading' }),
    foregroundColor(changed ? palette.destructive : palette.secondaryLabel),
    disabled(!changed),
  ];
  const fanChanged = !sameSlots(slots, DEFAULT_GRIP_ACTIONS);
  const tilesChanged = !sameSlots(tiles, DEFAULT_GRIP_QUICK_TILES);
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
            <Text modifiers={footnote}>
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
            data={slots}
            keyExtractor={(action, index) => action ?? `empty-${index}`}
            recycling={false}
            onMove={(sources, destination) => save(moved(slots, sources, destination))}
            onDelete={(indices) => save(emptied(slots, indices))}>
            {({ item: action, index }) => {
              const choices = GRIP_ACTION_IDS.filter((item) => item === action || !slots.includes(item));
              return (
                <Picker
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
            }}
          </List.ForEach>
        </Section>
        <Section
          header={<SectionHeader palette={palette}>Quick actions</SectionHeader>}
          footer={
            <Text modifiers={footnote}>
              Slide to the Quick actions slot and a grid of these four tiles opens under your finger. Slide to a
              tile and lift to run it. Lift outside the grid to run nothing, or slide back to the button to see the
              Fan again. Tap Edit to drag the tiles into a new order. Swipe a tile to empty it. An empty tile stays
              empty.
            </Text>
          }
          modifiers={row}>
          <List.ForEach
            data={tiles}
            keyExtractor={(action, index) => action ?? `empty-tile-${index}`}
            recycling={false}
            onMove={(sources, destination) => saveTiles(moved(tiles, sources, destination))}
            onDelete={(indices) => saveTiles(emptied(tiles, indices))}>
            {({ item: action, index }) => {
              const choices = QUICK_TILE_CHOICES.filter((item) => item === action || !tiles.includes(item));
              return (
                <Picker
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
            }}
          </List.ForEach>
        </Section>
        <Section modifiers={row}>
          <Button
            label="Restore Fan slots"
            role="destructive"
            onPress={() => confirmRestore('Restore the default Fan slots?', () => save(DEFAULT_GRIP_ACTIONS))}
            modifiers={restoreRow(fanChanged)}
          />
          <Button
            label="Restore Quick actions"
            role="destructive"
            onPress={() => confirmRestore('Restore the default Quick actions?', () => update({ gripQuickTiles: undefined }))}
            modifiers={restoreRow(tilesChanged)}
          />
        </Section>
      </SettingsPage>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
