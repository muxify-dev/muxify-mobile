import { useNavigation, useRoute, type NativeStackNavigationProp } from 'expo-router';
import { useLayoutEffect } from 'react';

import { backName } from './link-stack';

/** Names beside the chevron the screen that Back goes to, when that is not Home. See ADR 0118. */
export function useBackName(): void {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const { key } = useRoute();
  useLayoutEffect(() => {
    let shown: string | null = null;
    const update = () => {
      const routes = navigation.getState()?.routes ?? [];
      const name = backName(routes[routes.findIndex((route) => route.key === key) - 1]);
      if (name === shown) return;
      shown = name;
      navigation.setOptions(name === null
        ? { headerBackButtonDisplayMode: 'minimal', headerBackTitle: undefined }
        : { headerBackButtonDisplayMode: 'default', headerBackTitle: name });
    };
    update();
    return navigation.addListener('state', update);
  }, [navigation, key]);
}
