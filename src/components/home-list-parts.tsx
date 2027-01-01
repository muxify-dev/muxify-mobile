import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import {
  Background,
  HStack,
  Rectangle,
  Text,
  UnevenRoundedRectangle,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  font,
  foregroundColor,
  frame,
  id,
  onGeometryChange,
  opacity,
  padding,
} from '@expo/ui/swift-ui/modifiers';

import { RowPressSurface, rowPressSurface } from '@/components/row-press';
import type { Appearance } from '@/constants/app-theme';
import type { Frame } from '@/domain/viewport-probe';

/*
 * The grouped look that a Form draws for itself, drawn by hand: Home's list is
 * a LazyVStack, which keeps a scroll anchor and scrolls to an id (the Form
 * does neither), and a LazyVStack has no section, row or separator of its own.
 * Each row stays one direct child of the stack, with its own `id`, so a scroll
 * target is a row.
 */

/** Where a row sits in its Host's group, which says which corners the group rounds. */
export type GroupPlace = 'only' | 'first' | 'middle' | 'last';

export function groupPlace(index: number, count: number): GroupPlace {
  if (count === 1) return 'only';
  return index === 0 ? 'first' : index === count - 1 ? 'last' : 'middle';
}

const GROUP_RADIUS = 12;
/** Under a Host's last card, which is the space between one Host and the next. */
export const HOST_GAP = 24;
/** Under a card that has another card of the same Host below it. */
export const CARD_GAP = 16;
/**
 * One pixel, the separator of a system List. A half point is a pixel and a
 * half on a 3x screen, so every other row would start on a half pixel and
 * snap up or down by chance each time the stack lays out again: a row would
 * move by a pixel with nothing changed above it (ADR 0081).
 */
const SEPARATOR = StyleSheet.hairlineWidth;
/**
 * Where the separator starts, as in a system List: at the text, past the
 * row's padding (16), its 24 pt icon and the 12 pt between them.
 */
const SEPARATOR_INSET = 16 + 24 + 12;

/** How much of the accent the surface of the Last Opened has: the card stands out, and its grey Topic Note stays easy to read. */
const MARKED_ALPHA = 0.16;

/**
 * What a row is drawn on: the grouped list's own surface, with a light accent
 * tint over it on the Last Opened (ADR 0115). The system has no tinted
 * surface, and a system colour has no alpha of its own, so the accent is a
 * second layer.
 */
export function RowSurface({ palette, marked, top = 0, bottom = 0 }: { palette: Appearance; marked: boolean; top?: number; bottom?: number }) {
  const corners = { topLeadingRadius: top, topTrailingRadius: top, bottomLeadingRadius: bottom, bottomTrailingRadius: bottom };
  const surface = <UnevenRoundedRectangle {...corners} modifiers={[foregroundColor(palette.rowSurface)]} />;
  if (!marked) return surface;
  return (
    <ZStack>
      {surface}
      <UnevenRoundedRectangle {...corners} modifiers={[foregroundColor(palette.controlAccent), opacity(MARKED_ALPHA)]} />
    </ZStack>
  );
}

/**
 * One row of a Board group's card: its surface, its corners where the card
 * ends, and a separator under it where the card goes on. `gapBelow` is the
 * space under the card, on the row that ends it. The surface goes grey while
 * the row's Button is pressed, as a List row does.
 */
export function GroupedRow({ rowId, place, palette, gapBelow, dimmed = false, marked = false, onFrame, children }: {
  rowId: string;
  place: GroupPlace;
  palette: Appearance;
  gapBelow: number;
  /** A Host Problem dims the rows it keeps. */
  dimmed?: boolean;
  /** The Last Opened: the whole surface has a light accent tint (ADR 0115). */
  marked?: boolean;
  /** Told where the row is, only while the order wait asks (ADR 0083). */
  onFrame?: (frame: Frame) => void;
  children: ReactNode;
}) {
  const top = place === 'only' || place === 'first' ? GROUP_RADIUS : 0;
  const bottom = place === 'only' || place === 'last' ? GROUP_RADIUS : 0;
  const ends = bottom > 0;
  return (
    <VStack spacing={0} modifiers={[id(rowId), padding({ horizontal: 16, bottom: ends ? gapBelow : 0 }), ...frameEvents(onFrame)]}>
      <Background>
        <VStack spacing={0} modifiers={[rowPressSurface({ top, bottom })]}>
          <HStack spacing={0} modifiers={[opacity(dimmed ? 0.5 : 1)]}>
            <VStack
              alignment="leading"
              spacing={0}
              modifiers={[padding({ horizontal: 16, vertical: 11 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
              <RowPressSurface.Provider value>{children}</RowPressSurface.Provider>
            </VStack>
          </HStack>
          {ends ? null : (
            <Rectangle modifiers={[frame({ height: SEPARATOR }), padding({ leading: SEPARATOR_INSET }), foregroundColor(palette.separator)]} />
          )}
        </VStack>
        <Background.Content>
          <RowSurface palette={palette} marked={marked} top={top} bottom={bottom} />
        </Background.Content>
      </Background>
    </VStack>
  );
}

const frameEvents = (onFrame: ((frame: Frame) => void) | undefined) =>
  onFrame === undefined ? [] : [onGeometryChange(({ y, height }) => onFrame({ y, height }))];

/**
 * The title of a Board group, as Pinned or Unbenched: small, grey, above its
 * card and not a row in it. It is a direct child of the list, with an id of
 * its own, as a row is.
 */
export function GroupTitle({ titleId, children, palette, onFrame }: { titleId: string; children: string; palette: Appearance; onFrame?: (frame: Frame) => void }) {
  return (
    <VStack alignment="leading" spacing={0} modifiers={[id(titleId), padding({ horizontal: 32, bottom: 6 }), frame({ maxWidth: 3000, alignment: 'leading' }), ...frameEvents(onFrame)]}>
      <Text modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundColor(palette.sectionHeader), accessibilityAddTraits(['isHeader'])]}>{children}</Text>
    </VStack>
  );
}

