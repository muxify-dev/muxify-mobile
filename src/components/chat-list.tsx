import { requireNativeView } from 'expo';
import { useImperativeHandle, useRef, useState, type ComponentType, type ReactNode, type Ref } from 'react';
import type { ColorValue, NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

import type { ChatListEvent, SavedPlace } from '@/chat/chat-list-contract';
import { batchJSON, encodeRows, forgetRows, NOTHING_SENT, type SentRows } from '@/chat/chat-list-encoder';
import type { ChatRow } from '@/chat/chat-rows';
import { CHAT_COLOURS } from '@/constants/app-theme';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

const say = speakingAs(deviceLog(), 'chat');

interface NativeProps {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** The `RowBatch` JSON of the newest change. Native applies it once, when it changes. */
  batch: string;
  place: SavedPlace | null;
  swipes: boolean;
  foreground: ColorValue;
  dim: ColorValue;
  grey: ColorValue;
  blue: ColorValue;
  /** The fill of the user's bubble. */
  accent: ColorValue;
  /** The height of the glass bar over the list: the rows scroll under it, and the first row starts below it. */
  topInset: number;
  /** False while the Terminal View shows: the list then gives the bar no scroll edge effect. */
  shown: boolean;
  onChatListEvent: (event: NativeSyntheticEvent<ChatListEvent>) => void;
}

interface NativeHandle {
  scrollToBottom(animated: boolean): Promise<void>;
}

const NativeChatList = requireNativeView('ChatList') as ComponentType<NativeProps & { ref?: Ref<NativeHandle> }>;

export interface ChatListHandle {
  scrollToBottom(): void;
}

/**
 * The Chat View's list (ADRs 0072 and 0073): `modules/chat-list`. It takes the rows as JS makes them, and sends
 * each change as a `RowBatch` with the content only of the rows that native does not have (D4). Its children
 * are the Bottom Slot (D3): one View at the top of the list, which native moves after the last row.
 */
export function ChatList({ ref, rows, open, place, swipes, topInset, shown, onEvent, style, children }: {
  ref?: Ref<ChatListHandle>;
  /** The rows to draw, oldest first, with the open Tool groups' members in place. */
  rows: readonly ChatRow[];
  open: ReadonlySet<string>;
  /** The place to open at; null opens at the bottom. Read when the list mounts. */
  place: SavedPlace | null;
  swipes: boolean;
  /** The height of the glass bar over the list (ADR 0097). */
  topInset: number;
  shown: boolean;
  onEvent: (event: ChatListEvent) => void;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  // What native holds, and the JSON of the last batch. A change of the rows makes a batch from it in the render,
  // and moves it on at once, as React allows for state from the last render: native gets each batch once.
  const [wire, setWire] = useState<{ sent: SentRows; json: string }>({ sent: NOTHING_SENT, json: '' });
  const { batch, sent } = encodeRows(rows, open, wire.sent);
  if (batch !== null) setWire({ sent, json: batchJSON(batch) });
  const [initialPlace] = useState(place);
  const native = useRef<NativeHandle>(null);
  useImperativeHandle(ref, () => ({ scrollToBottom: () => void native.current?.scrollToBottom(true) }), []);

  return (
    <NativeChatList
      ref={native}
      style={style}
      batch={wire.json}
      place={initialPlace}
      swipes={swipes}
      topInset={topInset}
      shown={shown}
      foreground={CHAT_COLOURS.label}
      dim={CHAT_COLOURS.secondaryLabel}
      grey={CHAT_COLOURS.grey}
      blue={CHAT_COLOURS.accent}
      accent={CHAT_COLOURS.accent}
      onChatListEvent={({ nativeEvent }) => {
        if (nativeEvent.type === 'resync') {
          // Native lost its rows: the next batch carries every row.
          setWire((now) => ({ sent: forgetRows(now.sent), json: now.json }));
          return;
        }
        if (nativeEvent.type === 'refused') {
          say(`the list refused the rows: ${nativeEvent.reason}`);
          return;
        }
        onEvent(nativeEvent);
      }}>
      {children}
    </NativeChatList>
  );
}
