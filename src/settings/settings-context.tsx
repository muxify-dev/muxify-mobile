import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  appearanceFor,
  paletteFor,
  sheetPaletteFor,
  Themes,
  type AnsiPalette,
  type Appearance,
  type SheetPalette,
  type TerminalPalette,
  type ThemeId,
} from '@/constants/app-theme';
import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import { deviceSettingsStore } from './device-settings';
import type { HostScreenTab } from '@/domain/host-screen';
import { DEFAULT_SETTINGS, resolveTheme, chooserListsFor, type ChooserLists, type Settings } from './settings';
import { describeError } from '@/lib/describe-error';
import { Appearance as NativeAppearance, useColorScheme } from 'react-native';
import { tryAgainAction, type ScreenNotice } from '@/domain/screen-notice';
import { systemClock } from '@/lib/clock';

interface SettingsContextValue {
  settings: Settings;
  /** Changes one or more settings, and writes them. */
  update: (change: Partial<Settings>) => void;
  updateChooserLists: (hostId: string, lists: ChooserLists) => void;
  /** Remembers the Host Screen tab the user chose on this Host. */
  rememberHostScreenTab: (hostId: string, tab: HostScreenTab) => void;
  /**
   * The Event for a save that failed, or null: Try again writes the settings
   * again and ✕ closes it. A screen that changes settings gives it to its
   * NoticeLayer (ADR 0060).
   */
  saveNotice: ScreenNotice | null;
  /** The Theme in use, from the appearance setting and the phone's. See resolveTheme. */
  theme: ThemeId;
  /** Whether the app is drawn light or dark, which the Theme in use decides. */
  appearance: 'light' | 'dark';
  /** The chrome colours for that appearance. */
  palette: Appearance;
  /** The colours the Terminal Screen's sheets are drawn with. */
  sheetPalette: SheetPalette;
  /** What the Surface is painted with. */
  terminal: TerminalPalette;
  /** The sixteen colours the Host's own output is painted with. */
  ansi: AnsiPalette | undefined;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/**
 * Holds the user's settings for the whole app.
 *
 * Shared rather than read per screen because the Theme is not only the
 * terminal's: it decides whether the app is light or dark, so changing it in
 * Settings, or the phone changing its appearance, has to repaint the list
 * behind it and the navigation bar above it in the same frame. A screen that
 * loaded its own copy would keep the old one.
 */
export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  // iOS reports light or dark once the app has a window; anything else is the
  // system default, which is light.
  const phoneScheme = useColorScheme() === 'dark' ? 'dark' : 'light';

  const current = useRef(settings);
  const [ready, setReady] = useState(false);
  const [saveFailure, setSaveFailure] = useState<{ reason: string; at: number } | null>(null);

  useEffect(() => {
    let present = true;
    void deviceSettingsStore().load().then((saved) => {
      if (!present) return;
      current.current = saved;
      setSettings(saved);
      setReady(true);
    });
    return () => { present = false; };
  }, []);

  // A save writes every setting, so one that goes through also ends the failure of an earlier one.
  const persist = useCallback((value: Settings) => {
    void deviceSettingsStore().save(value).then(
      () => setSaveFailure(null),
      (error: unknown) => setSaveFailure({ reason: describeError(error), at: systemClock.now() }),
    );
  }, []);

  const change = useCallback((makeNext: (value: Settings) => Settings) => {
    const next = makeNext(current.current);
    current.current = next;
    setSettings(next);
    persist(next);
  }, [persist]);

  const update = useCallback((patch: Partial<Settings>) => {
    change((value) => ({ ...value, ...patch }));
  }, [change]);

  const rememberHostScreenTab = useCallback((hostId: string, tab: HostScreenTab) => {
    change((value) => ({ ...value, hostScreenTabs: { ...value.hostScreenTabs, [hostId]: tab } }));
  }, [change]);

  const updateChooserLists = useCallback((hostId: string, lists: ChooserLists) => {
    change((value) => ({ ...value, chooserListPreferences: {
      ...value.chooserListPreferences, [hostId]: lists,
    } }));
  }, [change]);

  // The native chrome (tab bar, search field, keyboard, sheets) takes light or
  // dark from the window, not from our palette, so a Dark setting on a light
  // phone has to override the window too. System hands it back to the phone,
  // which is also what keeps useColorScheme above reporting the phone's own.
  useLayoutEffect(() => {
    if (!ready) return;
    NativeAppearance.setColorScheme(settings.appearance === 'system' ? 'unspecified' : settings.appearance);
  }, [ready, settings.appearance]);

  // The scroll lines follow the Setting from the first load on, so a launch with it on records its first scroll.
  useEffect(() => {
    if (ready) deviceScrollLog().set(settings.scrollLogging);
  }, [ready, settings.scrollLogging]);

  const retrySave = useCallback(() => {
    setSaveFailure(null);
    persist(settings);
  }, [persist, settings]);
  const saveNotice = useMemo<ScreenNotice | null>(() => saveFailure && {
    kind: 'event',
    key: 'settings-save',
    title: 'Could not save settings',
    reason: saveFailure.reason,
    at: saveFailure.at,
    close: {
      by: 'x',
      onClose: () => setSaveFailure(null),
      actions: [tryAgainAction(retrySave)],
    },
  }, [saveFailure, retrySave]);

  const theme = resolveTheme(settings, phoneScheme);
  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      update,
      rememberHostScreenTab,
      updateChooserLists,
      saveNotice,
      theme,
      appearance: appearanceFor(theme),
      palette: paletteFor(theme),
      sheetPalette: sheetPaletteFor(theme),
      terminal: Themes[theme].palette,
      ansi: Themes[theme].ansi,
    }),
    [settings, theme, update, rememberHostScreenTab, updateChooserLists, saveNotice],
  );

  if (!ready) return null;
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings needs a SettingsProvider above it');
  return value;
}

export function useChooserLists(hostId: string): ChooserLists {
  return chooserListsFor(useSettings().settings, hostId);
}
