import type { ReactNode } from 'react';

import {
  Background,
  Capsule,
  HStack,
  Rectangle,
  Text,
  UnevenRoundedRectangle,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
import {
  font,
  foregroundColor,
  frame,
  id,
  onGeometryChange,
  opacity,
  padding,
} from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';
import type { Frame } from '@/domain/viewport-probe';

/*
 * The grouped look that a Form draws for itself, drawn by hand: Home's list is
 * a LazyVStack, which keeps a scroll anchor and scrolls to an id (the Form
 * does neither), and a LazyVStack has no section, row or separator of its own.
 * Each row stays one direct child of the stack, with its own `id`, so a scroll
 * target is a row or a Host's header.
 */

/** Where a row sits in its Host's group, which says which corners the group rounds. */
export type GroupPlace = 'only' | 'first' | 'middle' | 'last';

export function groupPlace(index: number, count: number): GroupPlace {
  if (count === 1) return 'only';
  return index === 0 ? 'first' : index === count - 1 ? 'last' : 'middle';
}

const GROUP_RADIUS = 12;
/** The gutter at the left of a row, which holds the Host colour's mark: as wide as the row's own padding, so a mark moves no text. */
const MARK_GUTTER = 16;

/** The kinds of row that carry their Host's colour: the cards and the Session rows. The Bench and No Topic rows have none. */
export const MARKED_ROWS: ReadonlySet<string> = new Set(['topic', 'board-session', 'session']);

function HostMark({ colour }: { colour: string }) {
  return (
    <ZStack modifiers={[frame({ width: MARK_GUTTER, alignment: 'center' })]}>
      <Capsule modifiers={[frame({ width: 4 }), padding({ vertical: 9 }), foregroundColor(colour)]} />
    </ZStack>
  );
}
/** Under a Host's last card, which is the space between one Host and the next. */
export const HOST_GAP = 24;
/** Under a card that has another card of the same Host below it. */
export const CARD_GAP = 16;

/**
 * One row of a Board group's card: its surface, its corners where the card
 * ends, and a separator under it where the card goes on. `gapBelow` is the
 * space under the card, on the row that ends it.
 */
export function GroupedRow({ rowId, place, palette, gapBelow, dimmed = false, mark, onFrame, children }: {
  rowId: string;
  place: GroupPlace;
  palette: Appearance;
  gapBelow: number;
  /** A Host Problem dims the rows it keeps. */
  dimmed?: boolean;
  /** The colour of the row's Host, as a hex string, when Home shows Host colours and the row belongs to a Host (ADR 0084). */
  mark?: string;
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
        <VStack spacing={0}>
          <HStack spacing={0} modifiers={[opacity(dimmed ? 0.5 : 1)]}>
            {mark === undefined ? null : <HostMark colour={mark} />}
            <VStack
              alignment="leading"
              spacing={0}
              modifiers={[padding({ leading: mark === undefined ? MARK_GUTTER : 0, trailing: MARK_GUTTER, vertical: 11 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
              {children}
            </VStack>
          </HStack>
          {ends ? null : (
            <Rectangle modifiers={[frame({ height: 0.5 }), padding({ leading: 16 }), foregroundColor(palette.separator)]} />
          )}
        </VStack>
        <Background.Content>
          <UnevenRoundedRectangle
            topLeadingRadius={top}
            topTrailingRadius={top}
            bottomLeadingRadius={bottom}
            bottomTrailingRadius={bottom}
            modifiers={[foregroundColor(palette.rowSurface)]}
          />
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
      <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundColor(palette.sectionHeader)]}>{children}</Text>
    </VStack>
  );
}

