import { Pressable, Text, View } from 'react-native';

import { useReadRetry, type RetriedRead } from '@/hooks/use-read-retry';

/** The space stays above the text of a whole message even when the Host has answered, so that the text never moves. */
export function ChatReadLine({ read, loading }: { read: RetriedRead; loading: string }) {
  const { says, retry } = useReadRetry(read, null);
  const failed = says === 'failed';
  const text = says === 'loading' ? loading : says === 'trying' ? 'Trying again…' : says === 'slow' ? 'Still trying…' : read.error?.reason;
  return (
    <View pointerEvents="box-none" style={{ height: 32, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {says ? <Text pointerEvents="none" testID={failed ? 'chat-read-error' : 'chat-reading'}
        numberOfLines={1} style={{ flex: 1, color: failed ? '#ed453c' : '#cc8100' }}>{text}</Text> : null}
      {failed ? <Pressable onPress={retry} accessibilityRole="button" accessibilityLabel="Try again" hitSlop={6}>
        <Text style={{ color: '#287fdb' }}>Try again</Text>
      </Pressable> : null}
    </View>
  );
}
