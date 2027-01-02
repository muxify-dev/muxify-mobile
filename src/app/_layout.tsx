import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { LogBox } from 'react-native';

import { restoreProblems } from '@/diagnostics/saved-problems';
import { watchSandboxFaults } from '@/dev/sandbox-link-faults';
import { LivePagesProvider } from '@/browser/live-pages-context';
import { chromeHeaderColors } from '@/constants/app-theme';
import { KeyCommandsProvider, useKeyboardShortcuts } from '@/keyboard/key-commands';
import { backSwipeOptions } from '@/navigation/back-swipe';
import { SettingsProvider, useSettings } from '@/settings/settings-context';
import { systemClock } from '@/lib/clock';
import { deviceHostStore } from '@/storage/device-store';
import { AttachProvider } from '@/tmux/attach-context';
import { appConnections } from '@/tmux/ssh-connection';
import { keepListingsSaved } from '@/topics/saved-listings';

restoreProblems();
if (__DEV__) watchSandboxFaults();

export const unstable_settings = { anchor: 'index' };

// A screen push or pop drives react-native-screens' transition values on the
// native side. When a render moves their listeners, a native update can come
// while none is there, and React Native warns. Nothing is lost, but in a Debug
// build the warning's toast covers the bar at the bottom and the docked
// Composer, and takes the taps meant for them.
LogBox.ignoreLogs(['Sending `onAnimatedValueUpdate` with no listeners registered.']);

export default function RootLayout() {
  useEffect(() => keepListingsSaved(appConnections(), deviceHostStore(), systemClock), []);
  return (
    <SettingsProvider>
      {/* Above the navigator on purpose: the attached Session outlives every
          screen, so the thing that holds it cannot be inside one. Going Home
          changes what is on top and nothing else. See ADR 0007. */}
      <AttachProvider>
        {/* Above the navigator for the same reason: a Live Page outlives the
            Web View that shows it. See ADR 0033. */}
        <LivePagesProvider>
          <KeyCommandsProvider>
            <AppStack />
          </KeyCommandsProvider>
        </LivePagesProvider>
      </AttachProvider>
    </SettingsProvider>
  );
}

const APP_KEYS = {
  'open-settings': () => router.navigate('/settings'),
  back: () => {
    if (router.canGoBack()) router.back();
  },
};

/**
 * The navigation chrome, painted in whatever the chosen Theme wants.
 *
 * Light or dark is not the phone's setting here, it is the Theme's: Solarized is a
 * light terminal, and dark chrome around it would read as two apps. See
 * appearanceFor.
 */
function AppStack() {
  const { appearance, palette } = useSettings();
  useKeyboardShortcuts(APP_KEYS);

  const theme = useMemo(() => {
    const base = appearance === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: palette.background,
        card: palette.background,
        text: palette.toolbarTint,
        primary: palette.controlAccent,
        border: palette.separator,
      },
    };
  }, [appearance, palette]);

  // The system glass bar of iOS 26 over a list: the rows scroll under it, and
  // the scroll edge effect blurs them there. The opaque bar of screenOptions
  // stays only where a band of the Theme's colour goes over the terminal: the
  // Terminal Screen and the Web View paint that band themselves (HeaderBand).
  const glassBar = { headerStyle: { backgroundColor: 'transparent' } };
  // iOS 26 moves the large title into the page's scroll view, under the bar,
  // so an opaque bar would cover it.
  const largeTitle = {
    ...glassBar,
    headerLargeTitleEnabled: true,
    headerLargeTitleShadowVisible: false,
  };

  return (
    <ThemeProvider value={theme}>
      <StatusBar style={appearance === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          ...chromeHeaderColors(palette),
          headerTitleStyle: { color: palette.toolbarTint },
          headerTitleAlign: 'center',
          // No hairline under the title. The screens below are grouped lists
          // on their own background, so the rule separates the bar from
          // nothing — it only ever drew a line across the top of the app.
          headerShadowVisible: false,
          // A chevron on its own, as remux has it: the title of the screen you
          // came from is a word the user already read.
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: palette.background },
          // Back from the left edge only: a drag in the content is the
          // content's. See ADR 0080.
          ...backSwipeOptions('edge'),
        }}>
        <Stack.Screen name="index" options={{ title: 'Hosts' }} />
        {/* Settings and the pages it pushes have the large title of iOS
            Settings, which shrinks into the bar when the list scrolls. Home
            and the Terminal Screen keep the small title: there the title is a
            word the user already knows, and a large one only pushes the
            content down. */}
        <Stack.Screen name="settings" options={{ ...largeTitle, title: 'Settings' }} />
        <Stack.Screen name="hosts" options={{ ...largeTitle, title: 'Hosts' }} />
        <Stack.Screen name="quick-actions" options={{ ...largeTitle, title: 'Quick Actions' }} />
        <Stack.Screen name="grip-actions" options={{ ...largeTitle, title: 'Grip Actions' }} />
        <Stack.Screen name="keyboard-shortcuts" options={{ ...largeTitle, title: 'Keyboard Shortcuts' }} />
        <Stack.Screen name="chooser-lists" options={{ ...largeTitle, title: 'Chooser' }} />
        <Stack.Screen name="link-faults" options={{ ...glassBar, title: 'Test a problem' }} />
        <Stack.Screen name="logs" options={{ ...largeTitle, title: 'Logs' }} />
        {/* One Log's page has a small title: the title is the launch's name,
            which can be long. */}
        <Stack.Screen name="log" options={{ ...glassBar, title: 'Log' }} />
        <Stack.Screen
          name="host-form"
          options={{
            // A sheet, not a push: adding a Host is a detour from the list, and
            // the list staying visible behind it says so. Full height because
            // the form is longer than any part-height detent would show.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'New Host',
          }}
        />
        <Stack.Screen
          name="go-to"
          options={{
            // A sheet over the Terminal Screen or the Web View that asked for
            // it, so Cancel shows that screen as it was. Full height: the list
            // stands above the keyboard. See ADR 0059.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'Go to',
          }}
        />
        <Stack.Screen
          name="session-form"
          options={{
            // A short sheet: one field, and Home stays visible behind it
            // because that is where the new Session will appear.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.4],
            sheetGrabberVisible: true,
            title: 'New Session',
          }}
        />
        <Stack.Screen
          name="topic-form"
          options={{
            // A title field: half height leaves Home in view, where the new
            // Topic will be.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.5],
            sheetGrabberVisible: true,
            title: 'New Topic',
          }}
        />
        <Stack.Screen
          name="new-topic"
          options={{
            // Full height: the second step is a list above the keyboard.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'New Topic',
          }}
        />
        <Stack.Screen
          name="topic-edit"
          options={{
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.6],
            sheetGrabberVisible: true,
            title: 'Edit Topic',
          }}
        />
        <Stack.Screen
          name="topic-add-session"
          options={{
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.65, 1],
            sheetGrabberVisible: true,
            title: 'Add a Session',
          }}
        />
        <Stack.Screen
          name="move-to-topic"
          options={{
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.65, 1],
            sheetGrabberVisible: true,
            title: 'Move to Topic',
          }}
        />
        <Stack.Screen
          name="rename"
          options={{
            // One field, with what it renames in view behind it.
            ...glassBar,
            presentation: 'formSheet',
            sheetAllowedDetents: [0.4],
            sheetGrabberVisible: true,
            title: 'Rename',
          }}
        />
        {/* The title is the page's own, which the screen sets when it has one. */}
        <Stack.Screen name="web-view" options={{ title: '' }} />
        <Stack.Screen
          name="terminal"
          options={{
            headerShown: true,
            headerBackVisible: true,
            title: 'Session',
          }}
        />
        {/* A link to a Session, until the Terminal Screen takes its place. */}
        <Stack.Screen name="select" options={{ title: 'Session' }} />
        {/* The place that a link took the user from, until Back shows it again. */}
        <Stack.Screen name="return-to" options={{ title: 'Session' }} />
        {/* A sub-agent's chat, pushed from its thread row. Its title is the Pane's, which the screen sets. */}
        <Stack.Screen name="chat-thread" options={{ headerShown: true, headerBackVisible: true, title: '' }} />
      </Stack>
    </ThemeProvider>
  );
}
