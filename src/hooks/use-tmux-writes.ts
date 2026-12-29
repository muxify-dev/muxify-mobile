import { useMemo } from 'react';
import { Alert } from 'react-native';

import {
  endAlert,
  sendTmuxOrder,
  TMUX_ORDER_LABEL,
  tmuxOrderTarget,
  type TmuxOrder,
} from '@/topics/tmux-order';

import { useHostWrites } from './use-host-write';
import { reportWrite } from './use-card-writes';
import { useRaisedNotices } from './use-raised-notices';

/**
 * The Session and Window Actions a row or a picker sends, and Mark All as
 * Read, as Host Writes the way a Topic card sends its orders: one write at a
 * time for each Session or Window, and an Event (`notices`) for a failed or
 * unsure end.
 * Nothing is read after the write: the Host Server pushes the Listing and the
 * Topic that show the result, which is also the check of an unsure write.
 */
export function useTmuxWrites(hostId: string, send: typeof sendTmuxOrder = sendTmuxOrder, onDone?: () => void) {
  const writes = useHostWrites(hostId, undefined, onDone);
  const { raise, notices } = useRaisedNotices('tmux-write');
  return useMemo(() => {
    const order = (sent: TmuxOrder) =>
      // Try again sends the order again without the confirm of a Kill or a Close: the user confirmed it once.
      reportWrite(raise, tmuxOrderTarget(sent), TMUX_ORDER_LABEL[sent.kind], () => writes.sendAndReport(tmuxOrderTarget(sent), async ({ host, step, refuse, unsure }) => {
        const write = await send(host, sent, () => step('sending'));
        if (write.kind === 'failed') refuse(write.error);
        if (write.kind === 'unknown') unsure(write.message);
      }, { placeholder: { kind: 'row', row: tmuxOrderTarget(sent), doing: TMUX_ORDER_LABEL[sent.kind] } }));
    /** Kill Session and Close Window: a confirm alert first, and the order only on its destructive button. */
    const confirm = (end: Extract<TmuxOrder, { kind: 'kill-session' | 'close-window' }>, name: string) => {
      const alert = endAlert(end.kind, name);
      Alert.alert(alert.title, alert.message, [
        { text: alert.confirm, style: 'destructive', onPress: () => void order(end) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    };
    return { order, confirm, writing: (target: string) => writes.state(target).kind === 'running', notices };
  }, [writes, send, raise, notices]);
}
