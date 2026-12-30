import { Text } from '@expo/ui/swift-ui';
import { font, foregroundColor, frame, lineLimit } from '@expo/ui/swift-ui/modifiers';

import type { Appearance } from '@/constants/app-theme';

/** Why a sheet did not save, in red under the field it is about. Its line stays in place. */
export function FieldError({ error, palette, reserved }: { error: string | undefined; palette: Appearance; reserved?: boolean }) {
  if (!reserved && !error) return null;
  return (
    <Text
      modifiers={[
        font({ textStyle: 'footnote' }),
        foregroundColor(palette.destructive),
        ...(reserved ? [lineLimit(1), frame({ height: 20 })] : []),
        frame({ maxWidth: 3000, alignment: 'leading' }),
      ]}>
      {error ?? ' '}
    </Text>
  );
}
