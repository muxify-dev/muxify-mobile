import { useState } from 'react';
import { PlatformColor, Text, View } from 'react-native';

import type { Cover, CoverAction } from '@/domain/cover';
import { useSettings } from '@/settings/settings-context';

import { Banner } from './banner';

// A changed key needs a decision even when the user has left the Host list.
// Keep it above the controls so the user can still scroll the Pane or page.
export function HostKeyQuestion({ cover, host, fingerprint, onAction, scrollback }: {
  scrollback?: { olderUnavailable: boolean };
  cover: Cover; host: string; fingerprint?: string; onAction: (action: CoverAction) => void;
}) {
  const { palette, appearance } = useSettings();
  const failure = cover.kind === 'connection-screen' ? cover.failure
    : cover.kind === 'content' && cover.says.kind === 'failure' ? cover.says.failure : null;
  if (failure?.stop !== 'key-changed') return null;
  return (
    <View style={{ position: 'absolute', bottom: scrollback ? 56 : 8, left: 8, right: 8 }} pointerEvents="box-none">
      {scrollback?.olderUnavailable && (
        <Text pointerEvents="none" style={{ alignSelf: 'center', color: PlatformColor('systemOrange'), backgroundColor: palette.background }}>
          Older output needs the link
        </Text>
      )}
      <Decision key={JSON.stringify([host, fingerprint])} host={host} fingerprint={fingerprint}
        onAction={onAction} palette={palette} appearance={appearance} />
    </View>
  );
}

function Decision({ host, fingerprint, onAction, palette, appearance }: {
  host: string; fingerprint?: string; onAction: (action: CoverAction) => void;
} & Pick<ReturnType<typeof useSettings>, 'palette' | 'appearance'>) {
  const [review, setReview] = useState(false);
  const title = review ? 'Check this fingerprint with the Host owner' : `The host key of ${host} changed`;
  return (
    <Banner title={title} body={review ? fingerprint : undefined} showFullBody tone="warning"
      leading={{ symbol: 'exclamationmark.triangle.fill' }} palette={palette} appearance={appearance}
      accessibilityLabel={review ? title + '. ' + fingerprint : title} testID="host-key-question"
      actions={[
        { id: 'review', label: review ? 'Accept new key' : 'Review', disabled: !fingerprint,
          onPress: () => review ? onAction('accept-key') : setReview(true) },
        { id: 'go-home', testID: 'go-home', label: 'Go Home', prominent: false, onPress: () => onAction('go-home') },
      ]} />
  );
}
