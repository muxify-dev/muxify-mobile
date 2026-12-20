import { PlatformColor, type ColorValue } from 'react-native';

/**
 * The app's chrome colours, and the terminal Themes the user can pick between.
 *
 * The Theme paints only the Terminal View. The chrome round it (Home,
 * Settings, the route sheets, the sheets over the terminal, the Connection
 * Screen, the notices) is in iOS's own semantic colours, so it is the system
 * light or dark, with Increase Contrast and the elevated colours of a sheet.
 * Light or dark is the Appearance's: the window takes it (settings-context),
 * and each colour below resolves in the appearance of the view that paints it.
 * See ADR 0091.
 */
export interface Appearance {
  /** Behind a grouped list. */
  background: ColorValue;
  /** A row sitting on it. */
  rowSurface: ColorValue;
  /** Between rows. */
  separator: ColorValue;
  /** A section's title, above its rows. */
  sectionHeader: ColorValue;
  /** Navigation bar buttons and titles. */
  toolbarTint: ColorValue;
  /** Switches, steppers, links: anything the user can act on. */
  controlAccent: ColorValue;
  /** A row's leading glyph. */
  rowIcon: ColorValue;
  /** Secondary text inside a row. */
  secondaryLabel: ColorValue;
  /** Something destructive. */
  destructive: ColorValue;
  /** The plus that adds a row, iOS's own insert green. */
  insert: ColorValue;
  /** The chevron at the end of a row that opens a page or a form. */
  chevron: ColorValue;
}

/** The chrome's colours, the same object in both appearances: each one resolves where it is drawn. */
export const CHROME: Appearance = {
  background: PlatformColor('systemGroupedBackground'),
  rowSurface: PlatformColor('secondarySystemGroupedBackground'),
  separator: PlatformColor('separator'),
  sectionHeader: PlatformColor('secondaryLabel'),
  toolbarTint: PlatformColor('label'),
  controlAccent: PlatformColor('systemBlue'),
  rowIcon: PlatformColor('secondaryLabel'),
  secondaryLabel: PlatformColor('secondaryLabel'),
  destructive: PlatformColor('systemRed'),
  insert: PlatformColor('systemGreen'),
  chevron: PlatformColor('tertiaryLabel'),
};

/**
 * The Terminal Screen's sheets, which are their own small world of colour.
 *
 * Separate from `Appearance` because a sheet is not a grouped list: it has a
 * well behind the Pane diagram, tiles, and a scrim for a label sitting over a
 * preview. None of those have a counterpart in a Form, and borrowing the
 * nearest one gave a sheet that looked like a settings screen that had fallen
 * over. They are system colours too, so in a sheet iOS gives the elevated
 * dark ones.
 */
export interface SheetPalette {
  /** The sheet itself. */
  sheet: ColorValue;
  /** Behind the Pane diagram: a well, a shade off the sheet. */
  well: ColorValue;
  /** A tile. The current one has the accent at its edge and on its title. */
  tile: ColorValue;
  stroke: ColorValue;
  accent: ColorValue;
  primary: ColorValue;
  secondary: ColorValue;
  /** Behind a label sitting over a preview, so it stays readable. */
  scrim: ColorValue;
}

export const SHEET_COLOURS: SheetPalette = {
  sheet: PlatformColor('systemGroupedBackground'),
  well: PlatformColor('tertiarySystemFill'),
  tile: PlatformColor('secondarySystemGroupedBackground'),
  stroke: PlatformColor('separator'),
  accent: PlatformColor('systemBlue'),
  primary: PlatformColor('label'),
  secondary: PlatformColor('secondaryLabel'),
  scrim: PlatformColor('systemBackground'),
};

/**
 * The Chat View's colours: the plain system background with the label
 * colours, as Messages has. Not the Theme's: the Chat View is the app's own
 * list, not terminal output (ADR 0094).
 */
export interface ChatColours {
  background: ColorValue;
  label: ColorValue;
  secondaryLabel: ColorValue;
  /** The native list puts it at a low opacity behind code, and on rules and card edges. */
  grey: ColorValue;
  /** Links, the user's bubble, a picked answer, and the button that does what the card asks. */
  accent: ColorValue;
  /** A card in the list, such as an Approval. */
  card: ColorValue;
  /** Behind code, and behind a button that is not the main one. */
  fill: ColorValue;
  separator: ColorValue;
  destructive: ColorValue;
}

export const CHAT_COLOURS: ChatColours = {
  background: PlatformColor('systemBackground'),
  label: PlatformColor('label'),
  secondaryLabel: PlatformColor('secondaryLabel'),
  grey: PlatformColor('systemGray'),
  accent: PlatformColor('systemBlue'),
  card: PlatformColor('secondarySystemBackground'),
  fill: PlatformColor('tertiarySystemFill'),
  separator: PlatformColor('separator'),
  destructive: PlatformColor('systemRed'),
};

/** What the Surface is painted with. One of these per Theme. */
export interface TerminalPalette {
  background: string;
  foreground: string;
  cursor: string;
  /** The dim tone the app draws its own terminal-ish text in. */
  dim: string;
  /**
   * The few ANSI colours the Theme preview needs, by their usual names. Not the
   * whole palette: this is a five-line sample, not a terminal.
   */
  blue: string;
  green: string;
  yellow: string;
  /** Bright black — line numbers, and the right half of the status line. */
  grey: string;
  /** ANSI 0 and 7: what the sample's status line is written in. */
  black: string;
  white: string;
}

/**
 * The sixteen colours a terminal application actually paints with.
 *
 * Without these a Theme only reaches the background, the foreground and the
 * cursor — every prompt, every `ls`, every diff keeps ghostty's own colours,
 * and picking Dracula changes almost nothing. Ordered as ANSI has them: the
 * eight normal colours, then the eight bright ones.
 *
 * Omitted for Ghostty Default, whose whole point is ghostty's own palette.
 */
export type AnsiPalette = readonly [
  string, string, string, string, string, string, string, string,
  string, string, string, string, string, string, string, string,
];

/** Whether a Theme is a light terminal or a dark one. */
export type ThemeKind = 'light' | 'dark';

export interface Theme {
  /** What the picker segment says. */
  name: string;
  /** The full name beside the preview, because "Gruvbox" alone does not say which half of it. */
  displayName: string;
  kind: ThemeKind;
  palette: TerminalPalette;
  ansi?: AnsiPalette;
}

/**
 * The Themes, light ones first, each in the order its picker shows them.
 *
 * Each Theme says its own kind, and the Light and Dark pickers each list only
 * their own: a light Theme chosen for the dark appearance is not a choice the
 * settings can hold. See LightThemeId.
 */
const THEME_TABLE = {
  'solarized-light': {
    name: 'Solarized',
    displayName: 'Solarized Light',
    kind: 'light',
    // Ethan Schoonover's palette with its standard ANSI mapping, which puts the
    // base tones in the bright slots: bright black is base03, the darkest of
    // them, so line numbers come out near-black on the cream ground. That is
    // how Solarized Light looks in every terminal, not a slip here.
    palette: {
      background: '#fdf6e3',
      foreground: '#657b83',
      cursor: '#657b83',
      dim: '#93a1a1',
      blue: '#268bd2',
      green: '#859900',
      yellow: '#b58900',
      grey: '#002b36',
      black: '#073642',
      white: '#eee8d5',
    },
    ansi: [
      '#073642', '#dc322f', '#859900', '#b58900',
      '#268bd2', '#d33682', '#2aa198', '#eee8d5',
      '#002b36', '#cb4b16', '#586e75', '#657b83',
      '#839496', '#6c71c4', '#93a1a1', '#fdf6e3',
    ],
  },
  'gruvbox-light': {
    name: 'Gruvbox',
    displayName: 'Gruvbox Light',
    kind: 'light',
    // Ghostty's own "Gruvbox Light" theme file, colour for colour.
    palette: {
      background: '#fbf1c7',
      foreground: '#3c3836',
      cursor: '#3c3836',
      dim: '#928374',
      blue: '#458588',
      green: '#98971a',
      yellow: '#d79921',
      grey: '#928374',
      black: '#fbf1c7',
      white: '#7c6f64',
    },
    ansi: [
      '#fbf1c7', '#cc241d', '#98971a', '#d79921',
      '#458588', '#b16286', '#689d6a', '#7c6f64',
      '#928374', '#9d0006', '#79740e', '#b57614',
      '#076678', '#8f3f71', '#427b58', '#3c3836',
    ],
  },
  ghostty: {
    name: 'Ghostty',
    displayName: 'Ghostty Default',
    kind: 'dark',
    palette: {
      background: '#11131a',
      foreground: '#e6e6e6',
      cursor: '#5aa9ff',
      dim: '#5a6072',
      blue: '#81a2be',
      green: '#b5bd68',
      yellow: '#f0c674',
      grey: '#666666',
      black: '#1d1f21',
      white: '#c5c8c6',
    },
  },
  dracula: {
    name: 'Dracula',
    displayName: 'Dracula',
    kind: 'dark',
    // The official terminal spec: draculatheme.com. Dracula's "blue" is its
    // purple, and the cursor is the foreground, as the spec has them.
    palette: {
      background: '#282a36',
      foreground: '#f8f8f2',
      cursor: '#f8f8f2',
      dim: '#6272a4',
      blue: '#bd93f9',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      grey: '#6272a4',
      black: '#21222c',
      white: '#f8f8f2',
    },
    ansi: [
      '#21222c', '#ff5555', '#50fa7b', '#f1fa8c',
      '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2',
      '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5',
      '#d6acff', '#ff92df', '#a4ffff', '#ffffff',
    ],
  },
  'gruvbox-dark-hard': {
    name: 'Gruvbox',
    displayName: 'Gruvbox Dark Hard',
    kind: 'dark',
    // Ghostty's own "Gruvbox Dark Hard" theme file, colour for colour.
    palette: {
      background: '#1d2021',
      foreground: '#ebdbb2',
      cursor: '#ebdbb2',
      dim: '#928374',
      blue: '#458588',
      green: '#98971a',
      yellow: '#d79921',
      grey: '#928374',
      black: '#1d2021',
      white: '#a89984',
    },
    ansi: [
      '#1d2021', '#cc241d', '#98971a', '#d79921',
      '#458588', '#b16286', '#689d6a', '#a89984',
      '#928374', '#fb4934', '#b8bb26', '#fabd2f',
      '#83a598', '#d3869b', '#8ec07c', '#ebdbb2',
    ],
  },
} as const satisfies Record<string, Theme>;

export type ThemeId = keyof typeof THEME_TABLE;
type ThemeIdOf<K extends ThemeKind> = { [Id in ThemeId]: (typeof THEME_TABLE)[Id]['kind'] extends K ? Id : never }[ThemeId];

export const Themes: Readonly<Record<ThemeId, Theme>> = THEME_TABLE;
export type LightThemeId = ThemeIdOf<'light'>;
export type DarkThemeId = ThemeIdOf<'dark'>;

/** The Light picker's Themes, in its order. */
export const LIGHT_THEME_IDS: readonly LightThemeId[] = ['solarized-light', 'gruvbox-light'];
/** The Dark picker's Themes, in its order. */
export const DARK_THEME_IDS: readonly DarkThemeId[] = ['ghostty', 'dracula', 'gruvbox-dark-hard'];

/** Every Theme, light ones first. */
export const THEME_IDS: readonly ThemeId[] = [...LIGHT_THEME_IDS, ...DARK_THEME_IDS];

export function isLightThemeId(value: unknown): value is LightThemeId {
  return (LIGHT_THEME_IDS as readonly unknown[]).includes(value);
}

export function isDarkThemeId(value: unknown): value is DarkThemeId {
  return (DARK_THEME_IDS as readonly unknown[]).includes(value);
}

/**
 * Whether the app is drawn light or dark: the kind of the Theme in use. The
 * Appearance chose that Theme (resolveTheme), so the system colours of the
 * chrome and the terminal are always the same kind.
 */
export function appearanceFor(theme: ThemeId): ThemeKind {
  return Themes[theme].kind;
}

/** The navigation Header's colours over the app's chrome, for every screen. */
export function chromeHeaderColors(palette: Appearance) {
  return {
    headerStyle: { backgroundColor: palette.background },
    headerTintColor: palette.toolbarTint,
  };
}
