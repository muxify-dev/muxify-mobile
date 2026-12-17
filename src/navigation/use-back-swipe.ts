import { useNavigation, type NativeStackNavigationProp } from 'expo-router';
import { useLayoutEffect } from 'react';

import { backSwipeOptions, type BackSwipe } from './back-swipe';

/** A screen turns its back swipe on or off, also while it is on top. */
export function useBackSwipe(mode: BackSwipe): void {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  useLayoutEffect(() => {
    navigation.setOptions(backSwipeOptions(mode));
  }, [navigation, mode]);
}
