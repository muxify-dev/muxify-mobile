import type { ReactNode } from 'react';

import {
  Background,
  Button,
  Capsule,
  Ellipse,
  HStack,
  Image,
  Menu,
  ProgressView,
  Rectangle,
  Spacer,
  Text,
  UnevenRoundedRectangle,
  VStack,
  ZStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityIdentifier,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  controlSize,
  font,
  foregroundColor,
  frame,
  id,
  onGeometryChange,
  opacity,
  padding,
  shapes,
} from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';
import type { HostHeaderState } from '@/domain/host-header';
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

/** How a Host colour's mark is drawn at the row's left edge. */
export type MarkStyle = 'bar' | 'dot';
export const MARK_STYLE: MarkStyle = 'dot';

/** The kinds of row that carry their Host's colour: the cards and the Session rows. The Bench and No Topic rows have none. */
export const MARKED_ROWS: ReadonlySet<string> = new Set(['topic', 'board-session', 'session']);

/** A Host colour's mark, drawn inside the gutter of a row. */
function HostMark({ colour }: { colour: string }) {
  return (
    <ZStack modifiers={[frame({ width: MARK_GUTTER, alignment: 'center' })]}>
      {MARK_STYLE === 'dot' ? (
        <Ellipse modifiers={[frame({ width: 8, height: 8 }), foregroundColor(colour)]} />
      ) : (
        <Capsule modifiers={[frame({ width: 4 }), padding({ vertical: 9 }), foregroundColor(colour)]} />
      )}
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
              modifiers={[padding({ leading: mark === undefined ? 16 : 0, trailing: 16, vertical: 11 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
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

/** One line of 13 pt text and its Try again: the same height whatever the line says, so no state moves the rows under it. */
const STATE_LINE_HEIGHT = 16;
/** The name's row: the height of the name's line, which the ⋯ is centred on. */
const NAME_ROW_HEIGHT = 24;
/**
 * The ⋯'s touch area. Its row stays NAME_ROW_HEIGHT high, so the target runs
 * over the header's padding. The name's label is as tall, so the two start at
 * one height and the name comes first in the accessibility order: a list
 * container takes the label of its first element, and "Options for …" must be
 * the label of the ⋯ alone.
 */
const MENU_TOUCH = 44;
/** The small spinner of a try, drawn in the state line's own height. */
const SPINNER = 16;

/**
 * The head of a Host's section: its name, which collapses and opens the
 * section, and the Host's ⋯ menu, on one row that centres the ⋯ on the name;
 * and under it, full width, the one line of state. The line has one height
 * whatever it says, with a spinner before the words while a try runs. The
 * header is 52 pt high: 6 above, the row, the line, 6 below.
 */
export function HostHeader({ headerId, name, collapsed, state, onToggle, onTryAgain, palette, options }: {
  headerId: string;
  name: string;
  collapsed: boolean;
  state: HostHeaderState;
  onToggle: () => void;
  onTryAgain: () => void;
  palette: Appearance;
  /** The items of the ⋯ menu. */
  options: ReactNode;
}) {
  return (
    <VStack alignment="leading" spacing={0} modifiers={[id(headerId), padding({ horizontal: 32, top: 6, bottom: 6 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
      <HStack spacing={8} modifiers={[frame({ maxWidth: 3000, height: NAME_ROW_HEIGHT, alignment: 'leading' })]}>
        <Button
          onPress={onToggle}
          modifiers={[buttonStyle('plain'), accessibilityLabel(`${collapsed ? 'Expand' : 'Collapse'} ${name}`)]}>
          <HStack spacing={6} modifiers={[frame({ height: MENU_TOUCH })]}>
            <Text modifiers={[font({ size: 20, weight: 'bold' }), foregroundColor(palette.toolbarTint)]}>{name}</Text>
            <Image systemName={collapsed ? 'chevron.right' : 'chevron.down'} size={12} color={palette.secondaryLabel} />
          </HStack>
        </Button>
        <Spacer />
        <Menu
          label={
            <Image
              systemName="ellipsis"
              size={20}
              color={palette.controlAccent}
              modifiers={[frame({ width: MENU_TOUCH, height: MENU_TOUCH }), contentShape(shapes.rectangle())]}
            />
          }
          modifiers={[buttonStyle('plain'), accessibilityLabel(`Options for ${name}`), accessibilityIdentifier(`host-options-${name}`)]}>
          {options}
        </Menu>
      </HStack>
      <HStack spacing={4} modifiers={[frame({ maxWidth: 3000, height: STATE_LINE_HEIGHT, alignment: 'leading' })]}>
        {state.busy ? <ProgressView modifiers={[controlSize('mini'), frame({ width: SPINNER, height: SPINNER })]} /> : null}
        <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>{state.text}</Text>
        {state.tryAgain ? (
          <>
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>·</Text>
            <Button
              label="Try again"
              onPress={onTryAgain}
              modifiers={[
                buttonStyle('plain'),
                font({ size: 13, weight: 'semibold' }),
                foregroundColor(palette.controlAccent),
                accessibilityLabel(`Try ${name} again`),
              ]}
            />
          </>
        ) : null}
      </HStack>
    </VStack>
  );
}
