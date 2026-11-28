import type { OptionsItem } from '@/components/terminal-header';
import { otherView, type PaneView } from '@/chat/chat-view-choice';

/**
 * The Options entry that switches the active Pane's view: a toggle named Chat
 * View, on while the Chat View shows. `view` is null for a Pane with no Agent,
 * which has nothing to switch to, so the table has no entry and the Grip
 * action finds nothing to run and is dimmed.
 */
export function chatViewOption(view: PaneView | null, choose: (view: PaneView) => void): OptionsItem[] {
  if (view === null) return [];
  return [{
    kind: 'toggle',
    id: 'chat-view',
    label: 'Chat View',
    systemImage: 'bubble.left',
    isOn: view === 'chat',
    set: () => choose(otherView(view)),
  }];
}
