import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { LogBox } from 'react-native';

import { LivePagesProvider } from '@/browser/live-pages-context';
import { chromeHeaderColors } from '@/constants/app-theme';
import { KeyCommandsProvider, useKeyboardShortcuts } from '@/keyboard/key-commands';
import { backSwipeOptions } from '@/navigation/back-swipe';
import { CONTENT_POP } from '@/navigation/use-back-swipe';
import { SettingsProvider, useSettings } from '@/settings/settings-context';
import { AttachProvider } from '@/tmux/attach-context';

export const unstable_settings = { initialRouteName: 'index' };

// A screen push or pop drives react-native-screens' transition values on the
// native side. When a render moves their listeners, a native update can come
// while none is there, and React Native warns. Nothing is lost, but in a Debug
// build the warning's toast covers the bar at the bottom and the docked
// Composer, and takes the taps meant for them.
LogBox.ignoreLogs(['Sending `onAnimatedValueUpdate` with no listeners registered.']);

export default function RootLayout() {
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

// Navigate, not push: from Settings it stays put, and from a screen above
// Settings it goes back to it.
const OPEN_SETTINGS = { 'open-settings': () => router.navigate('/settings') };

/**
 * The navigation chrome, painted in whatever the chosen Theme wants.
 *
 * Light or dark is not the phone's setting here, it is the Theme's: Solarized is a
 * light terminal, and dark chrome around it would read as two apps. See
 * appearanceFor.
 */
function AppStack() {
  const { appearance, palette } = useSettings();
  useKeyboardShortcuts(OPEN_SETTINGS);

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
          // content's. See ADR 0034.
          ...backSwipeOptions('edge', CONTENT_POP),
        }}>
        <Stack.Screen name="index" options={{ title: 'Hosts' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="quick-actions" options={{ title: 'Quick Actions' }} />
        <Stack.Screen name="grip-actions" options={{ title: 'Grip Actions' }} />
        <Stack.Screen name="keyboard-shortcuts" options={{ title: 'Keyboard Shortcuts' }} />
        <Stack.Screen name="chooser-lists" options={{ title: 'Chooser' }} />
        <Stack.Screen
          name="host-form"
          options={{
            // A sheet, not a push: adding a Host is a detour from the list, and
            // the list staying visible behind it says so. Full height because
            // the form is longer than any part-height detent would show.
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'New Host',
          }}
        />
        <Stack.Screen name="hosts/[id]" options={{ title: 'Host' }} />
        <Stack.Screen
          name="go-to"
          options={{
            // A sheet over the Terminal Screen or the Web View that asked for
            // it, so Cancel shows that screen as it was. Full height: the list
            // stands above the keyboard. See ADR 0059.
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'Go to',
          }}
        />
        <Stack.Screen
          name="session-form"
          options={{
            // A short sheet: one field, and the Host Screen stays visible
            // behind it because that is where the new Session will appear.
            presentation: 'formSheet',
            sheetAllowedDetents: [0.4],
            sheetGrabberVisible: true,
            title: 'New Session',
          }}
        />
        <Stack.Screen
          name="topic-form"
          options={{
            // A title and a row of Tags: half height leaves the Host Screen in
            // view, where the new Topic will be.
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
            presentation: 'formSheet',
            sheetAllowedDetents: [1],
            sheetGrabberVisible: true,
            title: 'New Topic',
          }}
        />
        <Stack.Screen
          name="topic-edit"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [0.6],
            sheetGrabberVisible: true,
            title: 'Edit Topic',
          }}
        />
        <Stack.Screen
          name="topic-add-session"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [0.65, 1],
            sheetGrabberVisible: true,
            title: 'Add a Session',
          }}
        />
        <Stack.Screen
          name="move-to-topic"
          options={{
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
        {/* A sub-agent's chat, pushed from its thread row. Its title is the Pane's, which the screen sets. */}
        <Stack.Screen name="chat-thread" options={{ headerShown: true, headerBackVisible: true, title: '' }} />
      </Stack>
    </ThemeProvider>
  );
}
