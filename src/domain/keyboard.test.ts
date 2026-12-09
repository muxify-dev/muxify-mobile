import {
  intentFromComposer,
  keyboardHandOver,
  keyboardPlan,
  openIntent,
  physicalKeyboardLeft,
  sameKeyboardTarget,
  surfaceKeyboard,
  UNKNOWN_KEYBOARD,
  type KeyboardIntent,
  type KeyboardPlan,
  type KeyboardScreen,
  type KeyboardSnapshot,
} from './keyboard';
import type { PaneConversation } from '@/hooks/use-conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';

const ROW = 52;
const bounds = { x: 0, y: 0, width: 834, height: 1210 };
const docked = { x: 0, y: 870, width: 834, height: 340 };

const snapshot = (over: Partial<KeyboardSnapshot> = {}): KeyboardSnapshot => ({ physical: 'absent', confirmed: false, software: null, ...over });
const screen = (over: Partial<KeyboardScreen> = {}): KeyboardScreen => ({
  activePaneId: '%1',
  typingOpen: true,
  inputElsewhere: false,
  rootBounds: bounds,
  safeBottom: 20,
  keyRowHeight: ROW,
  chatShown: false,
  ...over,
});
const plan = (snap: Partial<KeyboardSnapshot> = {}, intent: KeyboardIntent = 'up', over: Partial<KeyboardScreen> = {}): KeyboardPlan =>
  keyboardPlan(snapshot(snap), intent, screen(over));

describe('keyboardPlan: the focus target', () => {
  it.each<[string, Partial<KeyboardSnapshot>, KeyboardIntent, Partial<KeyboardScreen>, KeyboardPlan['target']]>([
    ['the active Pane holds the keyboard the user wants up', {}, 'up', {}, { kind: 'pane', paneId: '%1' }],
    ['the new active Pane takes it at once, painted or not', {}, 'up', { activePaneId: '%2' }, { kind: 'pane', paneId: '%2' }],
    ['no Pane holds a keyboard the user wants down', {}, 'down', {}, { kind: 'none' }],
    ['no Pane holds it while keys cannot reach the Pane', {}, 'up', { typingOpen: false }, { kind: 'none' }],
    ['no Pane holds it before there is an active Pane', {}, 'up', { activePaneId: null }, { kind: 'none' }],
    ['a physical keyboard in use always wants the active Pane', { physical: 'inUse' }, 'down', {}, { kind: 'pane', paneId: '%1' }],
    ['a physical keyboard in use needs an active Pane', { physical: 'inUse' }, 'down', { activePaneId: null }, { kind: 'none' }],
    ['a Session just opened holds no keyboard until its feed answers', {}, 'onOpen', {}, { kind: 'none' }],
    ['a Session just opened holds none in the Chat View either', {}, 'onOpen', { chatShown: true }, { kind: 'none' }],
    ['a physical keyboard in use wins over a Session just opened', { physical: 'inUse' }, 'onOpen', {}, { kind: 'pane', paneId: '%1' }],
    ['a physical keyboard in use gives a Session just opened to the docked Composer', { physical: 'inUse' }, 'onOpen', { chatShown: true }, { kind: 'composer' }],
    ['a sheet over a Session just opened wins as for any Intent', {}, 'onOpen', { inputElsewhere: true }, { kind: 'elsewhere' }],
    ['an unknown physical keyboard is not in use: a keyboard wanted down stays down', { physical: 'unknown' }, 'down', {}, { kind: 'none' }],
    ['an unknown physical keyboard does not stop one the user wants up', { physical: 'unknown' }, 'up', {}, { kind: 'pane', paneId: '%1' }],
    ['the Composer, a Selection, a sheet or the Edge Drawer touches nothing here', {}, 'up', { inputElsewhere: true }, { kind: 'elsewhere' }],
    ['input elsewhere wins over a stopped Typing', {}, 'up', { inputElsewhere: true, typingOpen: false }, { kind: 'elsewhere' }],
    ['input elsewhere wins over a physical keyboard', { physical: 'inUse' }, 'up', { inputElsewhere: true }, { kind: 'elsewhere' }],
    ['in the Chat View a physical keyboard in use types into the docked Composer', { physical: 'inUse' }, 'down', { chatShown: true }, { kind: 'composer' }],
    ['the docked Composer takes the physical keyboard while Typing waits', { physical: 'inUse' }, 'up', { chatShown: true, typingOpen: false }, { kind: 'composer' }],
    ['in the Chat View a keyboard the user wants up goes to the docked Composer', {}, 'up', { chatShown: true }, { kind: 'composer' }],
    ['in the Chat View a keyboard the user wants down is held by nothing', {}, 'down', { chatShown: true }, { kind: 'none' }],
    ['the docked Composer takes a wanted keyboard while Typing waits, as for a physical one', {}, 'up', { chatShown: true, typingOpen: false }, { kind: 'composer' }],
    ['an unknown physical keyboard does not stop the Composer from taking a keyboard wanted up', { physical: 'unknown' }, 'up', { chatShown: true }, { kind: 'composer' }],
    ['a sheet, a Selection or the Edge Drawer over the Chat View wins over a keyboard wanted up', {}, 'up', { chatShown: true, inputElsewhere: true }, { kind: 'elsewhere' }],
    ['a sheet over the Chat View keeps the physical keyboard', { physical: 'inUse' }, 'up', { chatShown: true, inputElsewhere: true }, { kind: 'elsewhere' }],
  ])('%s', (_, snap, intent, over, target) => {
    expect(plan(snap, intent, over).target).toEqual(target);
  });
});

describe('keyboardPlan: the Key Row and the shortcut bar', () => {
  it.each<[string, KeyboardSnapshot['physical'], boolean, boolean]>([
    ['no physical keyboard: the Key Row shows, the bar is off', 'absent', true, false],
    ['a physical keyboard in use: no Key Row, the bar is on', 'inUse', false, true],
    ['before the first check: no Key Row, and no decision on the bar', 'unknown', false, false],
  ])('%s', (_, physical, keyRow, shortcutBar) => {
    const result = plan({ physical });
    expect(result.keyRow).toBe(keyRow);
    expect(result.shortcutBar).toBe(shortcutBar);
  });

  it('the Key Row follows the physical keyboard whatever the software keyboard does', () => {
    // Hiding the software keyboard alone does not hide the row (CONTEXT.md, Key Row).
    expect(plan({ physical: 'absent', software: docked }).keyRow).toBe(true);
    expect(plan({ physical: 'absent', software: null }).keyRow).toBe(true);
    expect(plan({ physical: 'inUse', software: docked }).keyRow).toBe(false);
    expect(plan({ physical: 'inUse', software: null }).keyRow).toBe(false);
  });

  it('the start before the native answer shows no Key Row', () => {
    expect(keyboardPlan(UNKNOWN_KEYBOARD, 'down', screen()).keyRow).toBe(false);
  });
});

describe('keyboardPlan: where the keyboard is and the room it leaves', () => {
  it('shows the keyboard when a software keyboard is in the window', () => {
    expect(plan({ software: docked }).keyboardShown).toBe(true);
    expect(plan({ software: null }).keyboardShown).toBe(false);
  });

  it('clears the docked keyboard and rests on the safe area without one', () => {
    expect(plan({ software: docked }).clearance).toEqual({ resting: 20, bottom: 340 });
    expect(plan({ software: null }).clearance).toEqual({ resting: 20, bottom: 20 });
  });

  it('leaves a floating keyboard over the content and the row at the bottom', () => {
    const floating = { x: 200, y: 600, width: 400, height: 200 };
    expect(plan({ software: floating }).clearance.bottom).toBe(20);
    expect(plan({ software: floating }).keyboardShown).toBe(true);
  });

  it('reserves the Key Row only while it shows', () => {
    expect(plan({ physical: 'absent' }).reservedBottom).toBe(ROW);
    expect(plan({ physical: 'inUse' }).reservedBottom).toBe(0);
    expect(plan({ physical: 'unknown' }).reservedBottom).toBe(0);
  });

  it('keeps the Window as tall with the keyboard up as down', () => {
    expect(plan({ physical: 'absent', software: docked }).windowHeight).toBe(1210 - ROW - 20);
    expect(plan({ physical: 'absent', software: null }).windowHeight).toBe(1210 - ROW - 20);
    expect(plan({ physical: 'inUse', software: null }).windowHeight).toBe(1210 - 20);
  });

  it('never gives the Window a negative height', () => {
    expect(plan({}, 'up', { rootBounds: { ...bounds, height: 10 } }).windowHeight).toBe(0);
  });
});

describe('physicalKeyboardLeft', () => {
  const at = (physical: KeyboardSnapshot['physical']) => snapshot({ physical, confirmed: true });

  it.each<[KeyboardSnapshot['physical'], KeyboardSnapshot['physical'], boolean]>([
    ['inUse', 'absent', true],
    ['inUse', 'inUse', false],
    ['inUse', 'unknown', false],
    ['absent', 'inUse', false],
    ['absent', 'absent', false],
    ['unknown', 'absent', false],
    ['unknown', 'inUse', false],
  ])('a confirmed keyboard, %s then %s: %s', (before, after, left) => {
    expect(physicalKeyboardLeft(at(before), at(after))).toBe(left);
  });

  it('is not a keyboard that left when only a check said it was there, as in the iOS simulator', () => {
    expect(physicalKeyboardLeft(snapshot({ physical: 'inUse' }), snapshot({ physical: 'absent' }))).toBe(false);
  });
});

describe('sameKeyboardTarget', () => {
  it('compares the kind, and the Pane of a Pane target', () => {
    expect(sameKeyboardTarget({ kind: 'pane', paneId: '%1' }, { kind: 'pane', paneId: '%1' })).toBe(true);
    expect(sameKeyboardTarget({ kind: 'pane', paneId: '%1' }, { kind: 'pane', paneId: '%2' })).toBe(false);
    expect(sameKeyboardTarget({ kind: 'none' }, { kind: 'elsewhere' })).toBe(false);
    expect(sameKeyboardTarget({ kind: 'none' }, { kind: 'none' })).toBe(true);
  });
});

describe('keyboardHandOver', () => {
  const slot = (id: string) => ({ pane: { id } });
  const a = slot('%0');
  const b = slot('%1');

  it('keeps the Surface that had the keyboard until the new one takes it, when a split takes the old one off the screen', () => {
    expect(keyboardHandOver(a, b, [b])).toBe(a);
  });

  it('lets it go when the new Surface has taken the keyboard', () => {
    expect(keyboardHandOver(b, b, [b])).toBeNull();
  });

  it('keeps nothing extra while the old Surface is still on screen, as in a split that is not zoomed', () => {
    expect(keyboardHandOver(a, b, [a, b])).toBeNull();
  });

  it('keeps nothing when no Surface takes the keyboard', () => {
    expect(keyboardHandOver(a, undefined, [b])).toBeNull();
    expect(keyboardHandOver(null, b, [b])).toBeNull();
  });
});

describe('surfaceKeyboard', () => {
  it('gives the keyboard to the target Pane, and has the other Surfaces keep what they have so the target takes it from them', () => {
    const target = { kind: 'pane', paneId: '%2' } as const;
    expect(surfaceKeyboard(target, '%2')).toBe('take');
    expect(surfaceKeyboard(target, '%1')).toBe('keep');
  });

  it('has every Surface give it up when nothing or the docked Composer is the target', () => {
    expect(surfaceKeyboard({ kind: 'none' }, '%1')).toBe('give');
    expect(surfaceKeyboard({ kind: 'composer' }, '%1')).toBe('give');
  });

  it('touches nothing while input is elsewhere', () => {
    expect(surfaceKeyboard({ kind: 'elsewhere' }, '%1')).toBe('keep');
  });
});

describe('intentFromComposer', () => {
  it('turns a user tap into up and a user dismiss into down', () => {
    expect(intentFromComposer(true, false)).toBe('up');
    expect(intentFromComposer(false, false)).toBe('down');
  });

  it('says nothing while something else has input: the system moved the keyboard, not the user', () => {
    expect(intentFromComposer(true, true)).toBeNull();
    expect(intentFromComposer(false, true)).toBeNull();
  });
});

describe('openIntent', () => {
  const following = (over: Partial<ConversationState>): PaneConversation => ({
    kind: 'following', conversation: { ...emptyConversation, ...over }, statusSince: 0,
  });
  it.each<[string, PaneConversation, boolean, 'up' | 'down' | null]>([
    ['a new Agent with no conversation id: you will write', following({ agent: 'claude' }), false, 'up'],
    ['a new Agent with an id and no Entries: you will write', following({ agent: 'claude', id: 'a', count: 0 }), false, 'up'],
    ['an Agent with a conversation: you will read', following({ agent: 'claude', id: 'a', count: 3 }), false, 'down'],
    ['a Pane with no Agent', following({ agent: null }), false, 'down'],
    ['a Host with no Host Server feed', { kind: 'no-feed' }, false, 'down'],
    ['a feed that failed', { kind: 'failed', error: 'closed' }, false, 'down'],
    ['a feed that has not answered, in time', { kind: 'waiting' }, false, null],
    ['a feed that has not answered, and is late', { kind: 'waiting' }, true, 'down'],
    ['a late flag changes no answer that came', following({ agent: 'claude' }), true, 'up'],
  ])('%s', (_, feed, late, intent) => {
    expect(openIntent(feed, late)).toBe(intent);
  });
});
