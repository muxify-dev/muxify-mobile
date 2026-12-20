import { buttonStyle, createModifier } from '@expo/ui/swift-ui/modifiers';
import { requireOptionalNativeModule } from 'expo';
import { createContext, useContext } from 'react';

// The module registers the modifiers when it is made. Jest has no native modules.
requireOptionalNativeModule('RowPress');

/**
 * The press of a system List row, for the rows that Home draws by hand: the
 * row goes grey under the finger, and its label does not dim. The row's
 * Button reports the press, and the surface around it, which owns the row's
 * padding and corners, paints the grey. See modules/row-press.
 */
const ROW_PRESS = createModifier('rowPressButton', {});
const PLAIN = buttonStyle('plain');

/** Paints the grey of a pressed row on the surface, with the surface's corner radii. */
export const rowPressSurface = ({ top, bottom }: { top: number; bottom: number }) => createModifier('rowPressSurface', { top, bottom });

/** True inside a surface that paints the press, as Home's GroupedRow. */
export const RowPressSurface = createContext(false);

/**
 * The style of a row's Button: the List press inside a surface that paints
 * it, and `plain` elsewhere (the Title Sheet), where nothing would paint it.
 */
export function useRowButtonStyle() {
  return useContext(RowPressSurface) ? ROW_PRESS : PLAIN;
}
