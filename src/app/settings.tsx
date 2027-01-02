import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  HStack,
  Picker,
  Section,
  Spacer,
  Stepper,
  Text,
  Toggle,
  VStack,
} from '@expo/ui/swift-ui';
import {
  background,
  clipShape,
  cornerRadius,
  disabled,
  fixedSize,
  font,
  foregroundColor,
  frame,
  listRowBackground,
  monospacedDigit,
  padding,
  pickerStyle,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';

import { SectionHeader } from '@/components/section-header';
import { TailscaleSection } from '@/components/tailscale-section';
import { TitleChooserSection } from '@/components/title-chooser-section';
import { DARK_THEME_IDS, LIGHT_THEME_IDS, Themes, type Appearance, type ThemeId } from '@/constants/app-theme';
import { SettingsPage } from '@/components/settings-page';
import { ResetProblems } from '@/components/reset-problems';
import { useProblemMenu } from '@/ssh/link-faults/menu';
import { PushRow } from '@/components/push-row';
import { deviceHostStore } from '@/storage/device-store';
import { useSettings } from '@/settings/settings-context';
import {
  APPEARANCE_SETTINGS,
  DEFAULT_EXPLICIT_FONT_SIZE,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type AppearanceSetting,
} from '@/settings/settings';

const APPEARANCE_NAMES: Record<AppearanceSetting, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** The few lines of code the Theme preview shows. */
const PREVIEW_LINES: { number: string; text: string }[] = [
  { number: '1', text: '#include <iostream>' },
  { number: '2', text: '' },
  { number: '3', text: 'int main() {' },
  { number: '4', text: '  std::cout << "muxify";' },
  { number: '5', text: '}' },
];

/**
 * The Settings screen: a native grouped Form, pushed onto the stack.
 *
 * Every control here is the system's own — Toggle, Stepper, segmented Picker —
 * rather than something hand-built to look like it. They behave exactly as they
 * do everywhere else on the phone, which is the whole argument for using them.
 *
 * Saved on every change rather than behind a Done button: there is nothing here
 * that is half-entered, so there is nothing to confirm.
 */
export default function SettingsScreen() {
  const router = useRouter();
  const { settings: value, update, palette } = useSettings();
  const testCount = useProblemMenu().active.length;
  const usesDefaultSize = value.fontSize === null;
  const shownSize = value.fontSize ?? DEFAULT_EXPLICIT_FONT_SIZE;

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: 'Settings' }} />
      <SettingsPage>
        <Section modifiers={[listRowBackground(palette.rowSurface)]}>
          <HostsRow palette={palette} onPress={() => router.push('/hosts')} />
        </Section>
        <TailscaleSection palette={palette} />
        <Section
          header={<SectionHeader palette={palette}>Diagnostics</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Scroll logging puts the scroll positions and row keys of the Chat View and the
              Scrollback in the Log, never any text. It is off by default because it fills the Log.
              Long press haptic taps once when a long press in the Terminal View takes, before
              the text comes.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <PushRow title="Logs" systemImage="doc.text" palette={palette} onPress={() => router.push('/logs')} />
          <PushRow title="Test a problem" systemImage="waveform.path.ecg" palette={palette}
            value={testCount ? `${testCount} on` : undefined} onPress={() => router.push('/link-faults')} />
          <ResetProblems />
          <Toggle
            label="Scroll logging"
            isOn={value.scrollLogging}
            onIsOnChange={(on) => update({ scrollLogging: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
          <Toggle
            label="Long press haptic"
            isOn={value.pressHaptic}
            onIsOnChange={(on) => update({ pressHaptic: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Font</SectionHeader>}
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Use default size"
            isOn={usesDefaultSize}
            onIsOnChange={(on) =>
              update({ fontSize: on ? null : DEFAULT_EXPLICIT_FONT_SIZE })
            }
            modifiers={[tint(palette.controlAccent)]}
          />

          <HStack modifiers={[frame({ maxWidth: 3000 }), disabled(usesDefaultSize)]}>
            <Text>Font size</Text>
            <Spacer />
            <Text
              modifiers={[
                monospacedDigit(),
                foregroundColor(
                  usesDefaultSize ? palette.secondaryLabel : palette.toolbarTint,
                ),
                padding({ trailing: 12 }),
              ]}>
              {String(shownSize)}
            </Text>
            {/* An unlabelled Stepper is just the minus and plus, which is
                what sits at the end of the row. */}
            <Stepper
              label=""
              value={shownSize}
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              step={1}
              onValueChange={(next) => update({ fontSize: next })}
              // Without this the Stepper eats the whole row and the Spacer
              // above it has nothing left to push the value across with.
              modifiers={[fixedSize({ horizontal: true, vertical: false })]}
            />
          </HStack>

          <Toggle
            label="Ligatures"
            isOn={value.ligatures}
            onIsOnChange={(on) => update({ ligatures: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Appearance</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              System follows the phone. The app and the terminal use the Light theme or the
              Dark theme below.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Picker
            label=""
            selection={value.appearance}
            onSelectionChange={(next) => {
              const appearance = APPEARANCE_SETTINGS.find((each) => each === next);
              if (appearance) update({ appearance });
            }}
            modifiers={[pickerStyle('segmented')]}>
            {APPEARANCE_SETTINGS.map((each) => (
              <Text key={each} modifiers={[tag(each)]}>
                {APPEARANCE_NAMES[each]}
              </Text>
            ))}
          </Picker>
        </Section>

        <ThemeSection
          title="Light theme"
          ids={LIGHT_THEME_IDS}
          selection={value.lightTheme}
          onChange={(lightTheme) => update({ lightTheme })}
          palette={palette}
        />
        <ThemeSection
          title="Dark theme"
          ids={DARK_THEME_IDS}
          selection={value.darkTheme}
          onChange={(darkTheme) => update({ darkTheme })}
          palette={palette}
        />

        <Section
          header={<SectionHeader palette={palette}>Home</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Tints the card you opened last, so you can see where you stopped.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Mark Last Opened"
            isOn={value.markLastOpened}
            onIsOnChange={(on) => update({ markLastOpened: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Windows &amp; Panes</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              A phone is too narrow to read two Panes side by side, so a split Session arrives
              with one Pane filling the Window. The Panes sheet turns it off per Session.
              With tmux key bindings, the prefix and the other keys that the Host&apos;s tmux binds run
              their tmux command, and the app shows copy mode, menus and lists. Text that you copy in copy mode goes to the clipboard of this device.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Zoom multipane windows"
            isOn={value.zoomMultipaneWindows}
            onIsOnChange={(on) => update({ zoomMultipaneWindows: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
          <Toggle
            label="tmux key bindings"
            isOn={value.tmuxKeyBindings}
            onIsOnChange={(on) => update({ tmuxKeyBindings: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Destinations</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Hold the button at the right edge, then slide up to Destinations to open the Panes,
              Windows, Sessions and Tabs of the Topic or Session on screen. This trial hides every
              way into the Panes picker, so the Grip is the way to a Pane. The title tap stays.
              Zoom stays in Options.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Hide the Panes picker"
            isOn={value.hidePanesPicker}
            onIsOnChange={(on) => update({ hidePanesPicker: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
          <PushRow
            title="Grip Actions"
            systemImage="circle.grid.2x2"
            palette={palette}
            onPress={() => router.push('/grip-actions')}
          />
        </Section>

        <TitleChooserSection palette={palette} />

        <Section
          header={<SectionHeader palette={palette}>Chat View</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Opens a Pane where an Agent runs in the Chat View: its conversation, with its Approvals
              as cards and a Composer under it. Off, the Pane opens in the Terminal View, and the
              icon at the top right still shows the Chat View. The Chat View is in development.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Open Agents in the Chat View"
            isOn={value.openInChatView}
            onIsOnChange={(on) => update({ openInChatView: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Keyboard</SectionHeader>}
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <PushRow
            title="Quick Actions"
            systemImage="square.grid.2x2"
            palette={palette}
            onPress={() => router.push('/quick-actions')}
          />
          <PushRow
            title="Keyboard Shortcuts"
            systemImage="keyboard"
            palette={palette}
            onPress={() => router.push('/keyboard-shortcuts')}
          />
        </Section>

        <Section
          header={<SectionHeader palette={palette}>Startup</SectionHeader>}
          footer={
            <Text modifiers={[font({ textStyle: 'footnote' }), foregroundColor(palette.sectionHeader)]}>
              Opens the Session you were in when Muxify last closed.
            </Text>
          }
          modifiers={[listRowBackground(palette.rowSurface)]}>
          <Toggle
            label="Reconnect on start"
            isOn={value.reconnectOnStart}
            onIsOnChange={(on) => update({ reconnectOnStart: on })}
            modifiers={[tint(palette.controlAccent)]}
          />
        </Section>
      </SettingsPage>
    </View>
  );
}

/**
 * The row that opens Settings › Hosts, with the number of saved Hosts, the
 * ones that are off too. Re-read on focus, because the Hosts page adds and
 * deletes them.
 */
function HostsRow({ palette, onPress }: { palette: Appearance; onPress: () => void }) {
  const [count, setCount] = useState<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      void deviceHostStore().load().then((records) => setCount(records.hosts.length));
    }, []),
  );
  return (
    <PushRow
      title="Hosts"
      systemImage="server.rack"
      value={count === null ? undefined : String(count)}
      palette={palette}
      onPress={onPress}
    />
  );
}

/** A picker over the Themes of one kind, and a preview of the chosen one. */
function ThemeSection<Id extends ThemeId>({
  title,
  ids,
  selection,
  onChange,
  palette,
}: {
  title: string;
  ids: readonly Id[];
  selection: Id;
  onChange: (id: Id) => void;
  palette: Appearance;
}) {
  return (
    <Section
      header={<SectionHeader palette={palette}>{title}</SectionHeader>}
      modifiers={[listRowBackground(palette.rowSurface)]}>
      <Picker
        label=""
        selection={selection}
        onSelectionChange={(next) => {
          const id = ids.find((each) => each === next);
          if (id) onChange(id);
        }}
        modifiers={[pickerStyle('segmented')]}>
        {ids.map((id) => (
          <Text key={id} modifiers={[tag(id)]}>
            {Themes[id].name}
          </Text>
        ))}
      </Picker>

      <ThemePreview themeId={selection} palette={palette} />
    </Section>
  );
}

/**
 * What the chosen Theme looks like: the same five lines remux shows, in the
 * Theme's own colours, down to the editor status line along the bottom.
 */
function ThemePreview({ themeId, palette }: { themeId: ThemeId; palette: Appearance }) {
  const { displayName, palette: colours } = Themes[themeId];

  /** One line of the sample, as coloured runs. */
  const lines: { number: string; runs: { text: string; color: string }[] }[] = [
    {
      number: '1',
      runs: [
        { text: '#include ', color: colours.blue },
        { text: '<iostream>', color: colours.green },
      ],
    },
    { number: '2', runs: [] },
    {
      number: '3',
      runs: [
        { text: 'int', color: colours.yellow },
        { text: ' main() {', color: colours.foreground },
      ],
    },
    {
      number: '4',
      runs: [
        { text: '  std::cout << ', color: colours.foreground },
        { text: '"muxify"', color: colours.green },
        { text: ';', color: colours.foreground },
      ],
    },
    { number: '5', runs: [{ text: '}', color: colours.foreground }] },
  ];

  return (
    <VStack spacing={8} alignment="leading">
      <HStack>
        <Text modifiers={[font({ textStyle: 'headline' })]}>Preview</Text>
        <Spacer />
        <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundColor(palette.sectionHeader)]}>
          {displayName}
        </Text>
      </HStack>

      <VStack
        spacing={0}
        alignment="leading"
        modifiers={[
          frame({ maxWidth: 3000 }),
          background(colours.background),
          cornerRadius(8),
          clipShape('roundedRectangle', 8),
        ]}>
        <VStack spacing={0} alignment="leading" modifiers={[padding({ all: 10 })]}>
          {lines.map((line) => (
            <HStack key={line.number} spacing={0}>
              <Text
                modifiers={[
                  font({ size: 11, design: 'monospaced' }),
                  monospacedDigit(),
                  foregroundColor(colours.grey),
                ]}>
                {`${line.number} `}
              </Text>
              {line.runs.map((run, at) => (
                <Text
                  key={at}
                  modifiers={[
                    font({ size: 11, design: 'monospaced' }),
                    foregroundColor(run.color),
                  ]}>
                  {run.text}
                </Text>
              ))}
              <Spacer />
            </HStack>
          ))}
        </VStack>

        {/* The editor's mode line: the sample is a file open in vim, and this
            is the half of the picture that shows what the Theme does to a
            filled background rather than to text on the ground colour. */}
        <HStack spacing={0} modifiers={[frame({ maxWidth: 3000 })]}>
          <Text
            modifiers={[
              font({ size: 11, design: 'monospaced' }),
              padding({ horizontal: 6, vertical: 2 }),
              foregroundColor(colours.black),
              background(colours.blue),
            ]}>
            NORMAL
          </Text>
          <Text
            modifiers={[
              font({ size: 11, design: 'monospaced' }),
              padding({ horizontal: 6, vertical: 2 }),
              foregroundColor(colours.white),
              frame({ maxWidth: 3000, alignment: 'leading' }),
              background(colours.grey),
            ]}>
            test.cpp
          </Text>
        </HStack>
      </VStack>
    </VStack>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
