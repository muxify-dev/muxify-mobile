import React from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useApprovalAnswers } from '@/chat/answer';
import { parseConversationItem, type Approval } from '@/chat/conversation';
import { emptyConversation, reduceConversation, type ConversationState } from '@/chat/conversation-store';
import type { Appearance } from '@/constants/app-theme';
import { fakeHostServer } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';

import { ApprovalBar, heldApproval } from './approval-bar';

const recorded: string[] = [];
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockRecord(text) }) }));
const mockRecord = (text: string) => recorded.push(text);
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }) }),
}));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
// The theme module loads the app's CSS, which Jest cannot read; the Banner needs only its fonts.
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
// A phone with Liquid Glass: the bar must stay solid on it all the same.
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => true }));

/** The pinned Approvals: Claude Code's tool, question, plan and questions, then Codex's tool and question. */
const pinned = protocolFrames('9-approvals')
  .filter((frame) => frame.kind === 'item' && 'approval' in frame.item)
  .map((frame) => (parseConversationItem(frame.item) as { approval: Approval }).approval);
const CLAUDE_TOOL = pinned[0]!;
const CODEX_TOOL = pinned[4]!;
const CODEX_QUESTION = pinned[5]!;

const state = (approvals: Approval[]): ConversationState => ({ ...emptyConversation, id: 'c1', agent: 'codex', status: 'blocked', approvals });
const palette = { secondaryLabel: '#888', destructive: '#f00', toolbarTint: '#fff', controlAccent: '#0af', rowSurface: '#222', separator: '#333' } as Appearance;

describe('heldApproval', () => {
  it('offers a Codex Approval that the terminal waits for, in the Terminal View only', () => {
    expect(heldApproval('terminal', state([CODEX_TOOL]))).toEqual({ approval: CODEX_TOOL, toTerminal: CODEX_TOOL.options[2] });
    expect(heldApproval('chat', state([CODEX_TOOL]))).toBeNull();
    expect(heldApproval(null, state([CODEX_TOOL]))).toBeNull();
    expect(heldApproval('terminal', null)).toBeNull();
  });

  it('offers nothing where the terminal shows its own dialog: a Claude Code Approval or a Codex question', () => {
    expect(heldApproval('terminal', state([CLAUDE_TOOL, CODEX_QUESTION]))).toBeNull();
  });

  it('offers nothing once approval_closed by interrupt removed the Approval', () => {
    const closed = reduceConversation(state([CODEX_TOOL]), { kind: 'approval_closed', id: CODEX_TOOL.id, by: 'interrupt' });
    expect(heldApproval('terminal', closed)).toBeNull();
  });
});

describe('the Approval bar', () => {
  let renderer: ReactTestRenderer;
  let fake: ReturnType<typeof fakeHostServer>;

  function Bar() {
    const answers = useApprovalAnswers('host', fake);
    return <ApprovalBar held={heldApproval('terminal', state([CODEX_TOOL]))!} answers={answers} appearance="dark" palette={palette} />;
  }

  const answers = () => fake.requests.flatMap((payload) => ('answer' in payload ? [(payload as { answer: Record<string, unknown> }).answer] : []));
  const answerHere = () => renderer.root.find((node) => node.props.accessibilityLabel === 'Answer here' && typeof node.props.onPress === 'function');
  const busy = () => renderer.root.findAllByType(ActivityIndicator).length > 0;
  const texts = () => renderer.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
  const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    recorded.length = 0;
    fake = fakeHostServer();
  });
  afterEach(() => act(async () => renderer?.unmount()));

  it('says "Approval open in the Chat View · Answer here", and a tap sends one answer that gives the Approval to the terminal', async () => {
    let finish!: (ok: unknown) => void;
    fake.answer = () => new Promise((resolve) => { finish = resolve; });
    await act(async () => { renderer = create(<Bar />); });
    expect(texts()).toEqual(['Approval open in the Chat View', 'Answer here']);
    expect(busy()).toBe(false);
    await act(async () => answerHere().props.onPress());
    // Pending from the tap's render (ADR 0040), and a second tap sends nothing.
    expect(busy()).toBe(true);
    expect(answerHere().props.disabled).toBe(true);
    await act(async () => answerHere().props.onPress());
    await act(async () => finish({}));
    await settle();
    // The Host took it: the bar waits, pending, for the approval_closed that removes it.
    expect(busy()).toBe(true);
    expect(answers()).toEqual([{ approval: '4e5f6a7b', option: 'terminal', answers: null, text: null, request: expect.any(String) }]);
    expect(recorded).toContain('answers Approval 4e5f6a7b (tool) with option terminal');
  });

  it('is one solid line over the terminal: no glass, the row colour behind it, and a title that ends in "…" before it wraps', async () => {
    await act(async () => { renderer = create(<Bar />); });
    expect(renderer.root.findAll((node) => (node.type as unknown) === 'GlassView')).toHaveLength(0);
    const bar = renderer.root.find((node) => node.props.testID === 'approval-bar' && typeof node.type === 'string');
    expect(StyleSheet.flatten(bar.props.style).backgroundColor).toBe(palette.rowSurface);
    expect(bar.props.accessibilityLabel).toBe('Approval open in the Chat View · Answer here');
    const title = renderer.root.findAllByType(Text).find((node) => node.props.children === 'Approval open in the Chat View')!;
    expect(title.props.numberOfLines).toBe(1);
  });

  it('says why when the answer fails, and lets the user tap again', async () => {
    fake.answer = () => ({ error: 'unknown' });
    await act(async () => { renderer = create(<Bar />); });
    await act(async () => answerHere().props.onPress());
    await settle();
    expect(texts()).toContain('Not answered: the Host does not have this Approval now. Try again, or answer in the terminal.');
    expect(busy()).toBe(false);
    expect(answerHere().props.disabled).toBe(false);
  });
});
