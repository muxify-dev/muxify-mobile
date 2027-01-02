import type { NativeStackNavigationProp } from 'expo-router';

import type { StackRoute } from './link-stack';

let made = 0;

/**
 * Puts `routes` in the stack, with the last one on top. A route that has a key
 * stays the screen that it is. The router takes only a whole state, so each
 * new route gets a key here.
 */
export function resetStack(navigation: NativeStackNavigationProp<Record<string, object | undefined>>, routes: readonly StackRoute[]): void {
  navigation.reset({
    ...navigation.getState(),
    index: routes.length - 1,
    routes: routes.map((route) => ({ ...route, key: route.key ?? `${route.name}:link-${made++}` })),
  });
}
