import { createChatViewChoices } from './chat-view-choice';

describe('the choice of view for each Pane', () => {
  it('opens a Pane with an Agent in the Chat View, and any other Pane in the Terminal View', () => {
    const choices = createChatViewChoices();
    expect(choices.viewOf('h1', '%1', true)).toBe('chat');
    expect(choices.viewOf('h1', '%2', false)).toBe('terminal');
  });

  it('keeps a choice for its Pane, over what the Agent says, and gives it to no other Pane or Host', () => {
    const choices = createChatViewChoices();
    choices.choose('h1', '%1', 'terminal');
    choices.choose('h1', '%2', 'chat');
    expect(choices.viewOf('h1', '%1', true)).toBe('terminal');
    expect(choices.viewOf('h1', '%2', false)).toBe('chat');
    expect(choices.viewOf('h1', '%3', true)).toBe('chat');
    expect(choices.viewOf('h2', '%1', true)).toBe('chat');
  });

  it('tells its listeners of a change, and of nothing that changes nothing', () => {
    const choices = createChatViewChoices();
    const heard: string[] = [];
    const stop = choices.subscribe(() => heard.push(choices.viewOf('h1', '%1', true)));
    choices.choose('h1', '%1', 'terminal');
    choices.choose('h1', '%1', 'terminal');
    choices.choose('h1', '%1', 'chat');
    stop();
    choices.choose('h1', '%1', 'terminal');
    expect(heard).toEqual(['terminal', 'chat']);
  });
});
