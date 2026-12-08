import { parseSettings } from '@/settings/settings';
import {
  chordFor, chordLabel, KEYBOARD_ACTIONS, LIST_KEYS, listKeyLabel, rebind, sameChord, type KeyboardShortcuts, type RecordedKey,
} from './keyboard-shortcuts';

const press = (key: string, held: Partial<Omit<RecordedKey, 'key'>> = {}): RecordedKey => ({
  key, command: true, shift: false, option: false, control: false, ...held,
});

/** The action a chord runs, or undefined when the chord is for the Pane. */
const actionOf = (shortcuts: KeyboardShortcuts | undefined, { command: _, ...chord }: RecordedKey) =>
  KEYBOARD_ACTIONS.find((action) => sameChord(chordFor(shortcuts, action), chord));

describe('Keyboard Shortcuts', () => {
  it('starts with the defaults', () => {
    expect(chordLabel(chordFor(undefined, 'open-settings'))).toBe('⌘,');
    expect(chordLabel(chordFor(undefined, 'split-down'))).toBe('⇧⌘D');
    expect(chordLabel(chordFor(undefined, 'pane-left'))).toBe('⇧⌘H');
  });

  it('goes back and steps through the Panes with the keys of an iPad browser', () => {
    expect(chordLabel(chordFor(undefined, 'back'))).toBe('⌘[');
    expect(chordLabel(chordFor(undefined, 'pane-next'))).toBe('⇧⌘]');
    expect(chordLabel(chordFor(undefined, 'pane-previous'))).toBe('⇧⌘[');
    expect(actionOf(undefined, press('[', { shift: true }))).toBe('pane-previous');
  });

  it('has the keys of the Mac for Split right, Copy Pane text and Clear Pane', () => {
    expect(chordLabel(chordFor(undefined, 'split-right'))).toBe('⌘D');
    expect(chordLabel(chordFor(undefined, 'copy-pane'))).toBe('⌘C');
    expect(chordLabel(chordFor(undefined, 'clear-pane'))).toBe('⌘K');
  });

  it('has the keys of the Mac for Go to, New Topic, the tabs and one more Session', () => {
    expect(chordLabel(chordFor(undefined, 'go-to'))).toBe('⌘P');
    expect(chordLabel(chordFor(undefined, 'new-topic'))).toBe('⌘N');
    expect(chordLabel(chordFor(undefined, 'switch-tab'))).toBe('⌥⌘T');
    expect(chordLabel(chordFor(undefined, 'new-session-here'))).toBe('⌘↩');
  });

  it('leaves the page with ⌘W and reloads it with ⌘R, the keys of a browser', () => {
    expect(chordLabel(chordFor(undefined, 'leave-page'))).toBe('⌘W');
    expect(chordLabel(chordFor(undefined, 'reload-page'))).toBe('⌘R');
    expect(actionOf(undefined, press('w'))).toBe('leave-page');
    expect(actionOf(undefined, press('r'))).toBe('reload-page');
  });

  it('writes the List Keys with no ⌘', () => {
    expect(LIST_KEYS.map(listKeyLabel)).toEqual(['↑', '↓', '↩', '⎋', '⌥↩']);
  });

  it('gives an action a new key, and keeps it across a save', () => {
    const result = rebind(undefined, 'pane-left', press('h'));
    if (result.kind !== 'bound') throw new Error(result.kind);
    const saved = parseSettings(JSON.parse(JSON.stringify({ keyboardShortcuts: result.shortcuts })));
    expect(chordLabel(chordFor(saved.keyboardShortcuts, 'pane-left'))).toBe('⌘H');
    expect(chordLabel(chordFor(saved.keyboardShortcuts, 'pane-right'))).toBe('⇧⌘L');
  });

  it('runs Split right from the recorded key, and leaves its old key to the Pane', () => {
    const result = rebind(undefined, 'split-right', press('e'));
    if (result.kind !== 'bound') throw new Error(result.kind);
    expect(actionOf(result.shortcuts, press('e'))).toBe('split-right');
    expect(actionOf(result.shortcuts, press('d'))).toBeUndefined();
    expect(actionOf(undefined, press('d'))).toBe('split-right');
  });

  it('refuses a key without ⌘, which would be the Pane’s', () => {
    expect(rebind(undefined, 'pane-left', press('h', { command: false, control: true })).kind).toBe('no-command');
  });

  it('gives Switch Chat View and Terminal View ⇧⌘C, and refuses it to another action while it has it', () => {
    expect(chordLabel(chordFor(undefined, 'switch-view'))).toBe('⇧⌘C');
    expect(rebind(undefined, 'pane-left', press('c', { shift: true }))).toEqual({ kind: 'taken', by: 'switch-view' });
  });

  it('refuses a key another action has', () => {
    expect(rebind(undefined, 'pane-left', press('d'))).toEqual({ kind: 'taken', by: 'split-right' });
  });

  it('forgets a change set back to the default', () => {
    const changed = rebind(undefined, 'split-right', press('e'));
    if (changed.kind !== 'bound') throw new Error(changed.kind);
    expect(rebind(changed.shortcuts, 'split-right', press('d'))).toEqual({ kind: 'bound', shortcuts: {} });
  });

  it('drops a saved key it cannot read', () => {
    expect(parseSettings({ keyboardShortcuts: { 'pane-up': { key: 3 }, nope: { key: 'x' } } }).keyboardShortcuts)
      .toBeUndefined();
  });
});
