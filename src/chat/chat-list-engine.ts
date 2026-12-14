/**
 * Which list draws a Chat View (D2 of ADR 0072): today's inverted `FlatList`, or the native list of
 * `modules/chat-list`. The Settings switch chooses native, and the Chat View gets it while the native
 * list can draw all that the view shows. It draws every kind of row, with Markdown and links. Until
 * stage 4 it cannot draw the Bottom Slot: the Approval cards, Starting and "Nothing said yet".
 */
export type ChatEngine = 'react-native' | 'native';

export function chatEngine(nativeChosen: boolean, slot: { cards: boolean; starting: boolean; empty: boolean }): ChatEngine {
  return nativeChosen && !slot.cards && !slot.starting && !slot.empty ? 'native' : 'react-native';
}
