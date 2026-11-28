import { optionRun } from './options-table';
import { chatViewOption } from './chat-view-option';

describe('the Chat View entry of the Options table', () => {
  it('is there only when an Agent runs in the active Pane', () => {
    expect(chatViewOption(null, () => {})).toEqual([]);
    expect(chatViewOption('terminal', () => {})).toMatchObject([{ id: 'chat-view', label: 'Chat View', isOn: false }]);
    expect(chatViewOption('chat', () => {})).toMatchObject([{ id: 'chat-view', isOn: true }]);
  });

  it('flips the view when run, as the Grip action runs it, and the Grip action has nothing to run without an Agent', () => {
    const chosen: string[] = [];
    expect(optionRun(chatViewOption('chat', (view) => chosen.push(view)), 'chat-view')).toBeDefined();
    optionRun(chatViewOption('chat', (view) => chosen.push(view)), 'chat-view')!();
    optionRun(chatViewOption('terminal', (view) => chosen.push(view)), 'chat-view')!();
    expect(chosen).toEqual(['terminal', 'chat']);
    expect(optionRun(chatViewOption(null, () => {}), 'chat-view')).toBeUndefined();
  });
});
