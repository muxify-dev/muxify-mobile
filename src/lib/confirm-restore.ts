import { Alert } from 'react-native';

/**
 * Asks before a Restore row of a Settings page puts a list back to its
 * defaults, because the user's own choices in it go. Restore runs `restore`;
 * Cancel and a dismiss change nothing.
 */
export function confirmRestore(title: string, restore: () => void): void {
  Alert.alert(title, 'Your own choices in this list go.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Restore', style: 'destructive', onPress: restore },
  ]);
}

/** True when two slot lists hold the same actions in the same order, so a Restore would change nothing. */
export function sameSlots<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}
