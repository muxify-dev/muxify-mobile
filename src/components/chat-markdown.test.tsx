import { Linking, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TerminalPalette } from '@/constants/app-theme';

import { ChatMarkdown } from './chat-markdown';

const palette = { foreground: '#fff', grey: '#444444', blue: '#00f' } as TerminalPalette;
let renderer: ReactTestRenderer;
afterEach(() => act(async () => renderer?.unmount()));

const flat = (node: unknown): string =>
  typeof node === 'string' ? node : Array.isArray(node) ? node.map(flat).join('') : '';
const texts = () => renderer.root.findAllByType(Text).map((n) => flat(n.props.children));

it('draws headings, lists, code, links and tables as text', async () => {
  const md = '# Title\n\n- one\n- two\n\n`code` and [site](https://example.com)\n\n```\nfenced\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
  await act(async () => { renderer = create(<ChatMarkdown text={md} palette={palette} />); });
  const all = texts().join('|');
  for (const part of ['Title', 'one', 'two', 'code', 'site', 'fenced', 'a', '2']) expect(all).toContain(part);
});

it('opens a tapped link', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await act(async () => { renderer = create(<ChatMarkdown text="[site](https://example.com)" palette={palette} />); });
  renderer.root.findAll((n) => typeof n.props.onPress === 'function')[0]!.props.onPress();
  expect(open).toHaveBeenCalledWith('https://example.com');
});
