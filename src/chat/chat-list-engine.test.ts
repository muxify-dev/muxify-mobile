import { chatEngine } from './chat-list-engine';

const slot = { cards: false, starting: false, empty: false };

describe('the Chat View engine', () => {
  it('is native when the switch is on, for every kind of row, with Markdown and links', () => {
    expect(chatEngine(true, slot)).toBe('native');
  });

  it('is React Native while the switch is off', () => {
    expect(chatEngine(false, slot)).toBe('react-native');
  });

  it('is React Native for what the Bottom Slot must show, until stage 4', () => {
    expect(chatEngine(true, { ...slot, cards: true })).toBe('react-native');
    expect(chatEngine(true, { ...slot, starting: true })).toBe('react-native');
    expect(chatEngine(true, { ...slot, empty: true })).toBe('react-native');
  });
});
