import type { HostColour } from '@/domain/host-colour';

/** The iOS system colours, written out so they draw the same through any modifier. Light and dark follow the system's own values. */
const SYSTEM: Record<HostColour, { light: string; dark: string }> = {
  blue: { light: '#007aff', dark: '#0a84ff' },
  orange: { light: '#ff9500', dark: '#ff9f0a' },
  green: { light: '#34c759', dark: '#30d158' },
  purple: { light: '#af52de', dark: '#bf5af2' },
  pink: { light: '#ff2d55', dark: '#ff375f' },
  teal: { light: '#30b0c7', dark: '#40c8e0' },
  yellow: { light: '#ffcc00', dark: '#ffd60a' },
  red: { light: '#ff3b30', dark: '#ff453a' },
};

export function hostColourHex(colour: HostColour, appearance: 'light' | 'dark'): string {
  return SYSTEM[colour][appearance];
}

/** What a picker and VoiceOver call a colour. */
export function hostColourName(colour: HostColour): string {
  return colour.charAt(0).toUpperCase() + colour.slice(1);
}
