import { Alert } from 'react-native';

/**
 * Asks before a paste that the program in the Pane will run line by line.
 * Resolves true only for Paste: Cancel and a dismiss paste nothing. See
 * `paste` on the Attach.
 */
export function confirmRunLines(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      'Paste more than one line?',
      'The program in this Pane did not ask for bracketed paste. It can run each line as the line arrives.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Paste', style: 'destructive', onPress: () => resolve(true) },
      ],
      { onDismiss: () => resolve(false) },
    );
  });
}
