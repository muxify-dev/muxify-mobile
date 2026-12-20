import { createModifier } from '@expo/ui/swift-ui/modifiers';
import { requireOptionalNativeModule } from 'expo';

// The module registers the modifier when it is made. Jest has no native modules.
requireOptionalNativeModule('SafeAreaPadding');

/**
 * SwiftUI's `safeAreaPadding(.top, top)`: the view takes `top` more of safe
 * area at its top. See modules/safe-area-padding.
 */
export const safeAreaPadding = ({ top }: { top: number }) => createModifier('safeAreaPadding', { top });
