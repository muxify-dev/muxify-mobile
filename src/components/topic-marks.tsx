import type { ColorValue } from 'react-native';
import { Image } from '@expo/ui/swift-ui';
import type { SFSymbol } from 'sf-symbols-typescript';

import type { Appearance } from '@/constants/app-theme';
import type { Mark } from '@/topics/environment';

/** One SF Symbol for the one mark a card, Session or Window has, in the colour that says how urgent it is. */
export function MarkImage({ mark, palette }: { mark: Mark; palette: Appearance }) {
  const { symbol, color } = MARKS[mark](palette);
  return <Image systemName={symbol} size={17} color={color} />;
}

/** The symbol and colour of a mark, for a view drawn outside SwiftUI. */
export function markSymbol(mark: Mark, palette: Appearance): { symbol: SFSymbol; color: ColorValue } {
  return MARKS[mark](palette);
}

const MARKS: Record<Mark, (palette: Appearance) => { symbol: SFSymbol; color: ColorValue }> = {
  blocked: (palette) => ({ symbol: 'hand.raised.fill', color: palette.destructive }),
  failed: (palette) => ({ symbol: 'xmark.octagon.fill', color: palette.destructive }),
  unread: (palette) => ({ symbol: 'circle.fill', color: palette.controlAccent }),
  done: (palette) => ({ symbol: 'checkmark.circle.fill', color: palette.secondaryLabel }),
  working: (palette) => ({ symbol: 'arrow.triangle.2.circlepath', color: palette.secondaryLabel }),
};
