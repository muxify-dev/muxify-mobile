import React from 'react';
import { ScrollView, Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useApprovalAnswers } from '@/chat/answer';
import { parseConversationItem, type Approval } from '@/chat/conversation';
import { emptyConversation, reduceConversation, type ConversationState } from '@/chat/conversation-store';
import { HostServerError } from '@/ssh/host-server-channel';
import { fakeHostServer, lost } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';

import { AnswerTextSheet } from './answer-text-sheet';
import { CONFIRM_MS } from './approval-card';
import { ChatView, useChatNotices } from './chat-view';

const SENTINEL = 'SENTINEL-ANSWER';
/** What a card says when the Host has no such Approval: the card stays, and the user may answer again. */
const UNKNOWN_LINE = 'Not answered: the Host does not have this Approval now. Try again, or answer in the terminal.';
const SINCE = Date.now();
const recorded: string[] = [];

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockRecord(text) }) }));
const mockRecord = (text: string) => recorded.push(text);
jest.mock('@/hooks/use-keyboard', () => ({ subscribeKeyboard: () => () => {} }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }) }),
}));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: () => Promise.resolve(true) }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', sheetPalette: jest.requireActual('@/constants/app-theme').SHEET_COLOURS }) }));
// The system sheet shows its content while it is presented.
jest.mock('./react-sheet', () => ({
  ReactSheet: ({ isPresented, children }: { isPresented: boolean; children: unknown }) => (isPresented ? children : null),
}));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'View' }, useAnimatedStyle: () => ({}) }));


/** The Approvals of the pinned frames, in their order: a tool, a question, a plan, and two questions. */
const pinned = protocolFrames('9-approvals')
  .filter((frame) => frame.kind === 'item' && 'approval' in frame.item)
  .map((frame) => (parseConversationItem(frame.item) as { approval: Approval }).approval);
const [TOOL, QUESTION, PLAN, QUESTIONS, CODEX_TOOL, CODEX_QUESTION] = pinned as [Approval, Approval, Approval, Approval, Approval, Approval];
/** The tool Approval with the sentinel in each text that must stay out of the Log. */
const SECRET_TOOL: Approval = { ...TOOL, title: `Allow Bash: ${SENTINEL}?`, body: `rm ${SENTINEL}` };

const state = (approvals: Approval[]): ConversationState => ({
  ...emptyConversation, id: 'c1', agent: 'claude', status: 'blocked', count: 0, approvals,
});

const LEAVE = { label: 'Show Terminal', onPress: () => {} };
const NO_RAISE = { tell: () => {}, fail: () => {} };
let renderer: ReactTestRenderer;
let fake: ReturnType<typeof fakeHostServer>;
let toTerminal: jest.Mock;
let onSheet: jest.Mock;
/** Each `answer` request as the Host Server got it. */
const answers = () => fake.requests.flatMap((payload) => ('answer' in payload ? [(payload as { answer: Record<string, unknown> }).answer] : []));

/** The Chat View with the answers of the Terminal Screen, on a fake Host Server. */
function Screen({ approvals, conversation = state(approvals), linked = true }: { linked?: boolean; approvals: Approval[]; conversation?: ConversationState }) {
  const answers = useApprovalAnswers('host', fake, linked);
  const props = React.useMemo(() => ({ answers, onToTerminal: toTerminal, onSheet }), [answers]);
  const chat = useChatNotices({ chatKey: 'k', shown: true, conversation, read: null, onOlder: () => {}, onLeave: LEAVE });
  return (
    <ChatView
      scrollKey="k" conversation={conversation} statusSince={SINCE} appearance="dark"
      chat={chat} swipe={null} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={NO_RAISE} approvals={props}
    />
  );
}

const mount = (approvals: Approval[]) => act(async () => { renderer = create(<Screen approvals={approvals} />); });
const update = (approvals: Approval[]) => act(async () => { renderer.update(<Screen approvals={approvals} />); });
/** The buttons with the test id, as the card makes them. */
const byTestID = (id: string) => renderer.root.findAll((node) => node.props.testID === id && typeof node.type !== 'string' && typeof node.props.onPress === 'function' && node.props.accessibilityLabel !== undefined);
const has = (id: string) => renderer.root.findAll((node) => node.props.testID === id).length > 0;
const press = (id: string) => act(async () => { byTestID(id)[0]!.props.onPress(); });
// The chat draws its words in a read-only TextInput, so a reader can select them in place.
const texts = () => renderer.root.findAll((node) => node.type === Text || node.type === TextInput).map((node) => [node.props.children].flat().join(''));
/** Whether the control with the test id shows the pending spinner. */
const spins = (id: string) => byTestID(id)[0]!.findAll((node) => node.props.testID === 'approval-pending').length > 0;
const sheet = () => renderer.root.findByType(AnswerTextSheet);
const type = (text: string) => act(async () => { renderer.root.find((node) => node.props.testID === 'approval-text' && node.props.onChangeText).props.onChangeText(text); });
/** Lets the answer's promises run. */
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  recorded.length = 0;
  fake = fakeHostServer();
  fake.answer = () => ({});
  toTerminal = jest.fn();
  onSheet = jest.fn();
});
afterEach(() => act(async () => renderer?.unmount()));

describe('an Approval card', () => {
  it('keeps the question but refuses a late tap until the link returns', async () => {
    await mount([TOOL]);
    const allow = byTestID('approval-option-allow')[0]!.props.onPress;
    await act(async () => { renderer.update(<Screen approvals={[TOOL]} linked={false} />); });
    expect(texts()).toContain('Needs the link');
    expect(texts()).toContain(TOOL.title);
    await act(async () => { allow(); });
    await update([TOOL]);
    expect(answers()).toEqual([]);
    expect(texts()).not.toContain('Needs the link');
    await press('approval-option-allow');
    await settle();
    expect(answers()).toHaveLength(1);
  });

  it('draws exactly the options of the Approval, in its order, with its title, its body and what "Always allow…" changes', async () => {
    await mount([TOOL]);
    const options = renderer.root.findAll((node) => String(node.props.testID).startsWith('approval-option-') && typeof node.type !== 'string' && node.props.onPress && node.props.accessibilityLabel)
      .map((node) => node.props.accessibilityLabel);
    expect(options).toEqual(['Allow once', 'Always allow…', 'Deny…', 'Answer in Terminal']);
    expect(texts()).toEqual(expect.arrayContaining(['Allow Bash: touch x?', 'Make the file x', 'Always allow:', 'You can also answer in the terminal']));
    const effects = renderer.root.find((node) => node.props.testID === 'approval-effects-always' && node.props.accessibilityLabel);
    expect(effects.props.accessibilityLabel).toBe('Always allow:\nAlways allow Bash(touch:*) in this project, for you');
  });

  it('is in the Bottom Slot of the native list, and sends Allow once from there', async () => {
    await mount([TOOL]);
    const list = renderer.root.find((node) => typeof node.props.onChatListEvent === 'function' && typeof node.type !== 'string');
    expect(list.findAll((node) => node.props.testID === 'approval-option-allow')).not.toHaveLength(0);
    await press('approval-option-allow');
    await settle();
    expect(answers()).toEqual([{ approval: '0a1b2c3d', option: 'allow', answers: null, text: null, request: expect.any(String) }]);
  });

  it('sends Allow once as one answer, spins the tapped option from the tap, and keeps the others off until the end', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([TOOL]);
    await press('approval-option-allow');
    const allow = renderer.root.find((node) => node.props.testID === 'approval-option-allow' && node.props.onPress);
    expect(allow.findAll((node) => node.props.testID === 'approval-pending')).not.toHaveLength(0);
    expect(byTestID('approval-option-deny')[0]!.props.disabled).toBe(true);
    await press('approval-option-deny');
    await act(async () => finish({}));
    await settle();
    expect(answers()).toEqual([{ approval: '0a1b2c3d', option: 'allow', answers: null, text: null, request: expect.any(String) }]);
    // Won: the card waits for its approval_closed, with every option off.
    expect(byTestID('approval-option-allow')[0]!.props.disabled).toBe(true);
  });

  it('sends only the first of two taps in one render, with its own end', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([TOOL]);
    const allow = byTestID('approval-option-allow')[0]!.props.onPress;
    const terminal = byTestID('approval-option-terminal')[0]!.props.onPress;
    await act(async () => { allow(); terminal(); });
    await act(async () => finish({}));
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ option: 'allow' })]);
    expect(toTerminal).not.toHaveBeenCalled();
    expect(recorded.filter((line) => line.startsWith('answers Approval'))).toEqual(['answers Approval 0a1b2c3d (tool) with option allow']);
  });

  describe('"Always allow…"', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('sends nothing on one tap, and one answer on a second tap within 4 s', async () => {
      await mount([TOOL]);
      await press('approval-option-always');
      expect(texts()).toContain('Tap again: Always allow');
      await act(async () => { jest.advanceTimersByTime(CONFIRM_MS - 100); });
      expect(answers()).toHaveLength(0);
      await press('approval-confirm-always');
      await settle();
      expect(answers()).toEqual([expect.objectContaining({ option: 'always' })]);
    });

    it('arms again after 4 s: a tap then sends nothing', async () => {
      await mount([TOOL]);
      await press('approval-option-always');
      await act(async () => { jest.advanceTimersByTime(CONFIRM_MS + 1); });
      expect(has('approval-confirm-always')).toBe(false);
      await press('approval-option-always');
      await settle();
      expect(answers()).toHaveLength(0);
      expect(has('approval-confirm-always')).toBe(true);
    });
  });

  it('opens the sheet for "Deny…", and Send sends its text', async () => {
    await mount([SECRET_TOOL]);
    await press('approval-option-deny');
    expect(sheet().props.ask).toMatchObject({ send: 'Deny', required: false });
    // The Terminal Screen hears the sheet, so a hardware keyboard types into it and not into the docked Composer.
    expect(onSheet.mock.calls).toEqual([[true]]);
    await type(SENTINEL);
    await press('approval-text-send');
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ option: 'deny', text: SENTINEL })]);
    expect(has('approval-text')).toBe(false);
    expect(onSheet.mock.calls).toEqual([[true], [false]]);
  });

  it('keeps Send of "Change the plan…" off while the text is empty or only spaces', async () => {
    await mount([PLAN]);
    await press('approval-option-change');
    expect(byTestID('approval-text-send')[0]!.props.disabled).toBe(true);
    await type('   ');
    await press('approval-text-send');
    expect(answers()).toHaveLength(0);
    await type('add tests');
    await press('approval-text-send');
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ option: 'change', text: 'add tests' })]);
  });

  it('sends "Approve in Terminal" as one answer, then shows the Terminal View', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([PLAN]);
    await press('approval-option-terminal');
    expect(toTerminal).not.toHaveBeenCalled();
    await act(async () => finish({}));
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ option: 'terminal', text: null })]);
    expect(toTerminal).toHaveBeenCalledTimes(1);
  });

  it('keeps the Pane in the Chat View when "Approve in Terminal" fails, and says why', async () => {
    fake.answer = () => { throw new HostServerError('invalid', 'bad answer'); };
    await mount([PLAN]);
    await press('approval-option-terminal');
    await settle();
    expect(texts()).toContain('Not answered: bad answer');
    expect(toTerminal).not.toHaveBeenCalled();
  });

  it('shows the Terminal View when Check finds that an unsure "Approve in Terminal" won', async () => {
    let calls = 0;
    fake.answer = () => {
      calls += 1;
      if (calls <= 2) throw lost();
      return {};
    };
    await mount([PLAN]);
    await press('approval-option-terminal');
    await settle();
    expect(toTerminal).not.toHaveBeenCalled();
    await press('approval-check');
    await settle();
    expect(toTerminal).toHaveBeenCalledTimes(1);
  });

  it('shows a long plan in a scroll view of its own, with only its first pieces mounted', async () => {
    const steps = Array.from({ length: 1999 }, (_, i) => `- Step ${String(i + 1).padStart(4, '0')}: change the parser and test it.`);
    await mount([{ ...PLAN, body: `# A long plan\n\n${steps.join('\n')}\n` }]);
    const box = renderer.root.find((node) => node.props.testID === 'approval-plan-box' && typeof node.type !== 'string');
    // Its own scroll view: a swipe in the box moves the plan, not the chat list.
    expect(box.findAllByType(ScrollView)).not.toHaveLength(0);
    expect(texts().some((text) => text.includes('Step 0001:'))).toBe(true);
    expect(texts().some((text) => text.includes('Step 1999:'))).toBe(false);
  });

  it('sends the answer again once, with the same Request id, when the Host Server stops before its end', async () => {
    let calls = 0;
    fake.answer = () => {
      calls += 1;
      if (calls === 1) throw lost();
      return {};
    };
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    const [first, second] = answers();
    expect(answers()).toHaveLength(2);
    expect(second!.request).toBe(first!.request);
    expect(byTestID('approval-option-allow')[0]!.props.disabled).toBe(true);
  });

  it('shows Check when the second send gets no answer either, and Check asks again with the same Request id', async () => {
    let calls = 0;
    fake.answer = () => {
      calls += 1;
      if (calls <= 2) throw lost();
      return {};
    };
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    expect(has('approval-check')).toBe(true);
    expect(texts().join('\n')).toContain('The answer may have reached the Agent.');
    await press('approval-check');
    await settle();
    expect(new Set(answers().map((answer) => answer.request)).size).toBe(1);
    expect(answers()).toHaveLength(3);
    expect(has('approval-check')).toBe(false);
  });

  it('says "Answered in the terminal", not a failure, when the Host refuses a stale id', async () => {
    fake.answer = () => ({ error: 'stale' });
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    expect(texts()).toContain('Answered in the terminal');
    expect(has('approval-failure')).toBe(false);
  });

  it('says "Answered in the Chat View" when another answer won', async () => {
    fake.answer = () => ({ error: 'answered' });
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    expect(texts()).toContain('Answered in the Chat View');
  });

  it('lets the user answer again when the Host does not know the Approval, and says so', async () => {
    fake.answer = () => ({ error: 'unknown' });
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    expect(has('approval-closed')).toBe(false);
    expect(texts()).toContain(UNKNOWN_LINE);
    fake.answer = () => ({});
    await press('approval-option-allow');
    await settle();
    expect(answers()).toHaveLength(2);
    expect(texts()).not.toContain(UNKNOWN_LINE);
  });

  it('says why when the Host fails the answer, and lets the user answer again', async () => {
    fake.answer = () => { throw new HostServerError('invalid', 'bad answer'); };
    await mount([TOOL]);
    await press('approval-option-allow');
    await settle();
    expect(texts()).toContain('Not answered: bad answer');
    fake.answer = () => ({});
    await press('approval-option-allow');
    await settle();
    const [first, second] = answers();
    // The Host keeps a refusal with its id, so the new send has a new one.
    expect(second!.request).not.toBe(first!.request);
  });

  it('goes when approval_closed by terminal comes while its answer runs, and the late end changes nothing', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([TOOL]);
    await press('approval-option-allow');
    await update([]);
    expect(has('approval-card')).toBe(false);
    await act(async () => finish({ error: 'stale' }));
    await settle();
    expect(has('approval-card')).toBe(false);
    expect(toTerminal).not.toHaveBeenCalled();
  });

  it('answers a question that takes one answer at the tap of a label, with the option ids', async () => {
    await mount([QUESTION]);
    expect(texts()).toEqual(expect.arrayContaining(['Red', 'Red paint', 'Green paint', 'Other…']));
    await press('approval-pick-0-1');
    await settle();
    expect(answers()).toEqual([{ approval: '1b2c3d4e', option: null, answers: { 0: ['1'] }, text: null, request: expect.any(String) }]);
  });

  it('spins the tapped label of a question until the answer ends', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([QUESTION]);
    await press('approval-pick-0-1');
    expect(spins('approval-pick-0-1')).toBe(true);
    expect(spins('approval-pick-0-0')).toBe(false);
    await act(async () => finish({}));
    await settle();
    expect(spins('approval-pick-0-1')).toBe(false);
  });

  it('answers "Other…" of a question that takes one answer with its typed text, in `other`', async () => {
    await mount([QUESTION]);
    await press('approval-other-0');
    expect(sheet().props.ask).toMatchObject({ title: 'Which colour?', required: true });
    await type('  Purple, dark ');
    await press('approval-text-send');
    await settle();
    expect(answers()).toEqual([{ approval: '1b2c3d4e', option: null, answers: {}, other: { 0: 'Purple, dark' }, text: null, request: expect.any(String) }]);
  });

  it('waits for "Send answers" on two questions, and sends picks and a typed text together for the one that takes several', async () => {
    await mount([QUESTIONS]);
    expect(byTestID('approval-send-answers')[0]!.props.disabled).toBe(true);
    await press('approval-pick-0-2');
    await press('approval-pick-1-0');
    await press('approval-pick-1-2');
    await press('approval-other-1');
    await type('Kiwi, gold');
    await press('approval-text-send');
    expect(texts()).toContain('✓ Other: Kiwi, gold');
    expect(answers()).toHaveLength(0);
    await press('approval-send-answers');
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ answers: { 0: ['2'], 1: ['0', '2'] }, other: { 1: 'Kiwi, gold' } })]);
  });

  it('spins "Send answers" from its tap until the answer ends', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await mount([QUESTIONS]);
    await press('approval-pick-0-2');
    await press('approval-pick-1-0');
    await press('approval-send-answers');
    expect(spins('approval-send-answers')).toBe(true);
    expect(spins('approval-pick-1-0')).toBe(false);
    await act(async () => finish({}));
    await settle();
    expect(spins('approval-send-answers')).toBe(false);
  });

  it('shows an Approval of a kind it does not know read-only, with "Answer in Terminal"', async () => {
    await mount([{ ...TOOL, kind: null }]);
    expect(has('approval-option-allow')).toBe(false);
    await press('approval-option-terminal');
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ option: 'terminal' })]);
    expect(toTerminal).toHaveBeenCalledTimes(1);
  });

  it('logs the Approval id, kind and option id, and never its title, its body or the typed text', async () => {
    await mount([SECRET_TOOL]);
    await press('approval-option-deny');
    await type(SENTINEL);
    await press('approval-text-send');
    await settle();
    expect(recorded.join('\n')).not.toContain(SENTINEL);
    expect(recorded).toContain('answers Approval 0a1b2c3d (tool) with option deny');
    expect(recorded).toContain('answer to Approval 0a1b2c3d: taken');
  });
});

describe('a Codex Approval card', () => {
  const optionLabels = () => renderer.root.findAll((node) => /^approval-(option|pick|other|send)/.test(String(node.props.testID)) && typeof node.type !== 'string' && node.props.onPress && node.props.accessibilityLabel)
    .map((node) => node.props.accessibilityLabel);

  it('draws "Allow" and "Deny…" from its options, and says the terminal waits for the answer', async () => {
    await mount([CODEX_TOOL]);
    expect(optionLabels()).toEqual(['Allow', 'Deny…', 'Answer in Terminal']);
    expect(texts()).toEqual(expect.arrayContaining(['Run `touch x`?', 'Make the file x', 'The terminal waits for this answer']));
    expect(texts()).not.toContain('You can also answer in the terminal');
    await press('approval-option-allow');
    await settle();
    expect(answers()).toEqual([{ approval: '4e5f6a7b', option: 'allow', answers: null, text: null, request: expect.any(String) }]);
  });

  it('shows a Codex question read-only: its question and choices as words, and no answer but "Answer in Terminal"', async () => {
    await mount([CODEX_QUESTION]);
    expect(optionLabels()).toEqual(['Answer in Terminal']);
    expect(texts()).toEqual(expect.arrayContaining(['Codex asks', 'Which colour?\n• Red: Choose red.\n• Blue: Choose blue.']));
    expect(texts()).not.toContain('You can also answer in the terminal');
    expect(texts()).not.toContain('The terminal waits for this answer');
  });

  it('gives a Codex question to the terminal once, and while it stays open a second tap only shows the Terminal View', async () => {
    await mount([CODEX_QUESTION]);
    await press('approval-option-terminal');
    await settle();
    expect(answers()).toEqual([expect.objectContaining({ approval: 'question-call_9Kd4Rp2S', option: 'terminal' })]);
    expect(toTerminal).toHaveBeenCalledTimes(1);
    expect(texts()).toContain('The terminal has this Approval now. Answer it there.');
    expect(byTestID('approval-option-terminal')[0]!.props.disabled).toBe(false);
    await press('approval-option-terminal');
    await settle();
    expect(answers()).toHaveLength(1);
    expect(toTerminal).toHaveBeenCalledTimes(2);
  });

  it('goes at approval_closed by interrupt, and the chat shows the aborted marker that the feed sends', async () => {
    const prompt = { index: 0, at: null, role: 'user', tool: null, text: 'Make the file x', call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null } as const;
    const open = [
      { kind: 'entry', entry: prompt } as const,
      { kind: 'approval', approval: CODEX_TOOL } as const,
    ].reduce(reduceConversation, state([]));
    await act(async () => { renderer = create(<Screen approvals={[]} conversation={open} />); });
    expect(has('approval-card')).toBe(true);
    const closed = [
      { kind: 'approval_closed', id: CODEX_TOOL.id, by: 'interrupt' } as const,
      { kind: 'marker', marker: { before: 1, kind: 'aborted', at: null } } as const,
    ].reduce(reduceConversation, open);
    await act(async () => { renderer.update(<Screen approvals={[]} conversation={closed} />); });
    expect(has('approval-card')).toBe(false);
    // The native list draws the marker row: it is in the batch that JS sends it.
    const list = renderer.root.find((node) => typeof node.props.onChatListEvent === 'function' && typeof node.type !== 'string');
    expect(JSON.parse(list.props.batch as string).rows).toContainEqual(expect.objectContaining({ kind: 'marker', text: 'aborted' }));
  });
});
