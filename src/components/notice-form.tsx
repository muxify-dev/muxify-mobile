import { Form } from '@expo/ui/swift-ui';
import type { ComponentProps } from 'react';

import { contentMargins } from '@/lib/content-margins';

import { useNoticeInset } from './notice-inset';

/**
 * A SwiftUI Form that starts below the Banner of its NoticeLayer, and moves
 * once when the Banner comes or goes. `underBanner` is false for a Form that
 * sits below something that is already below the Banner, as a tab picker.
 */
export function NoticeForm({ modifiers = [], underBanner = true, ...form }: ComponentProps<typeof Form> & { underBanner?: boolean }) {
  const inset = useNoticeInset();
  return <Form modifiers={[...modifiers, contentMargins({ top: underBanner ? inset : 0 })]} {...form} />;
}
