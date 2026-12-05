// The module's own imports load first, with the flag as React Native left it.
import 'expo';
import 'react-native';

/*
 * expo-router draws the menus of a bottom `Stack.Toolbar` with its native link
 * preview views, and looks them up once, when its module loads, only on the
 * New Architecture. Jest runs the old one, so without this the ＋ menu of the
 * Host Screen's Go to bar renders nothing. Loading that module once with the
 * flag set makes it take the views, which the harness's `expo` mock answers
 * with named host elements; the flag is put back at once, as React Native's
 * own modules read it too.
 */
const global_ = globalThis as { RN$Bridgeless?: boolean };
const was = global_.RN$Bridgeless;
global_.RN$Bridgeless = true;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- it must load while the flag is set, which no import can.
  require('expo-router/build/link/preview/native');
} finally {
  global_.RN$Bridgeless = was;
}

