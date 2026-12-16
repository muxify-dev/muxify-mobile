import { requireOptionalNativeModule } from 'expo';

const composer = requireOptionalNativeModule<{ sayKeys(why: string): Promise<void> }>('ComposerInput');

/** Says in the App Log which view holds the keys after `why`, and again 1 s later: view numbers only, never text. */
export function sayComposerKeys(why: string) {
  void composer?.sayKeys(why).catch(() => {});
}
