import { Linking } from 'react-native';
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer';

import type { TerminalPalette } from '@/constants/app-theme';

import { createTestClock } from '@/lib/test-clock';

import { ChatMarkdown, COPIED_MS } from './chat-markdown';

jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
const copied: string[] = [];
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => { copied.push(text); return Promise.resolve(true); } }));

const palette = { foreground: '#fff', grey: '#444444', blue: '#00f', dim: '#888' } as TerminalPalette;
let renderer: ReactTestRenderer;
afterEach(() => act(async () => renderer?.unmount()));

function visibleText(node: ReactTestRendererJSON | ReactTestRendererJSON[] | string | null): string {
  if (node === null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(visibleText).join(' ');
  return node.children?.map(visibleText).join(' ') ?? '';
}

it('draws headings, lists, code, links and tables as text', async () => {
  const md = '# Title\n\n- one\n- two\n\n`code` and [site](https://example.com)\n\n```\nfenced\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
  await act(async () => { renderer = create(<ChatMarkdown text={md} palette={palette} />); });
  const all = visibleText(renderer.toJSON());
  for (const part of ['Title', 'one', 'two', 'code', 'site', 'fenced', 'a', '2']) expect(all).toContain(part);
});

it('opens a tapped link', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await act(async () => { renderer = create(<ChatMarkdown text="[site](https://example.com)" palette={palette} />); });
  const link = renderer.root.findAll((n) => n.props.children?.includes?.('site') && typeof n.props.onPress === 'function')[0];
  link!.props.onPress();
  expect(open).toHaveBeenCalledWith('https://example.com');
});

it('copies a code block without its fence and language, and shows a check for a moment', async () => {
  copied.length = 0;
  const clock = createTestClock();
  const md = 'Run:\n\n```sh\necho one\necho two\n```\n';
  await act(async () => { renderer = create(<ChatMarkdown text={md} palette={palette} clock={clock} />); });
  const button = () => renderer.root.findByProps({ testID: 'code-block-copy' });
  const symbol = () => renderer.root.findByType('SymbolView' as never).props.name;
  expect(symbol()).toBe('doc.on.doc');
  await act(async () => { button().props.onPress(); });
  expect(copied).toEqual(['echo one\necho two']);
  expect(symbol()).toBe('checkmark');
  expect(button().props.accessibilityLabel).toBe('Copied');
  await act(async () => { clock.advance(COPIED_MS); });
  expect(symbol()).toBe('doc.on.doc');
  expect(clock.pending()).toBe(0);
});
