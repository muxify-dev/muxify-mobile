import type { ReactNode } from 'react';

import {
  Background,
  Button,
  HStack,
  Image,
  Menu,
  Rectangle,
  Spacer,
  Text,
  UnevenRoundedRectangle,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundColor,
  frame,
  id,
  opacity,
  padding,
} from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';
import type { HostHeaderState } from '@/domain/host-header';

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
const GROUP_GAP = 20;

/** One row of a Host's group: its surface, its corners where the group ends, and a separator under it where the group goes on. */
export function GroupedRow({ rowId, place, palette, dimmed = false, children }: {
  rowId: string;
  place: GroupPlace;
  palette: Appearance;
  /** A Host Problem dims the rows it keeps. */
  dimmed?: boolean;
  children: ReactNode;
}) {
  const top = place === 'only' || place === 'first' ? GROUP_RADIUS : 0;
  const bottom = place === 'only' || place === 'last' ? GROUP_RADIUS : 0;
  const ends = bottom > 0;
  return (
    <VStack spacing={0} modifiers={[id(rowId), padding({ horizontal: 16, bottom: ends ? GROUP_GAP : 0 })]}>
      <Background>
        <VStack spacing={0}>
          <VStack
            alignment="leading"
            spacing={0}
            modifiers={[padding({ horizontal: 16, vertical: 11 }), frame({ maxWidth: 3000, alignment: 'leading' }), opacity(dimmed ? 0.5 : 1)]}>
            {children}
          </VStack>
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

/** A title inside a Host's group, as Pinned or Unbenched: small, grey, and the group's own. */
export function GroupTitle({ children, palette }: { children: string; palette: Appearance }) {
  return (
    <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundColor(palette.sectionHeader)]}>{children}</Text>
  );
}

/** Tall enough for one line of 13 pt text and its Try again, so no state moves the rows under it. */
const STATE_LINE_HEIGHT = 20;

/**
 * The head of a Host's section: its name, which collapses and opens the
 * section, the one line of state, and the Host's ⋯ menu. The line has one
 * height whatever it says.
 */
export function HostHeader({ headerId, name, collapsed, state, retrying, onToggle, onTryAgain, palette, options, accessory }: {
  headerId: string;
  name: string;
  collapsed: boolean;
  state: HostHeaderState;
  retrying: boolean;
  onToggle: () => void;
  onTryAgain: () => void;
  palette: Appearance;
  /** The items of the ⋯ menu. */
  options: ReactNode;
  /** In place of the state line, while a card moves: what the move says, and its Cancel. */
  accessory?: ReactNode;
}) {
  return (
    <HStack spacing={8} modifiers={[id(headerId), padding({ horizontal: 32, top: 12, bottom: 6 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
      <VStack alignment="leading" spacing={2} modifiers={[frame({ maxWidth: 3000, alignment: 'leading' })]}>
        <Button
          onPress={onToggle}
          modifiers={[buttonStyle('plain'), accessibilityLabel(`${collapsed ? 'Expand' : 'Collapse'} ${name}`)]}>
          <HStack spacing={6}>
            <Text modifiers={[font({ size: 20, weight: 'bold' }), foregroundColor(palette.toolbarTint)]}>{name}</Text>
            <Image systemName={collapsed ? 'chevron.right' : 'chevron.down'} size={12} color={palette.secondaryLabel} />
          </HStack>
        </Button>
        <HStack spacing={4} modifiers={[frame({ maxWidth: 3000, height: STATE_LINE_HEIGHT, alignment: 'leading' })]}>
          {accessory ?? (
            <>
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
                      disabled(retrying),
                      accessibilityLabel(`Try ${name} again`),
                    ]}
                  />
                </>
              ) : null}
            </>
          )}
        </HStack>
      </VStack>
      <Spacer />
      <Menu
        label={<Image systemName="ellipsis" size={20} color={palette.controlAccent} />}
        modifiers={[buttonStyle('plain'), accessibilityLabel(`Options for ${name}`)]}>
        {options}
      </Menu>
    </HStack>
  );
}
