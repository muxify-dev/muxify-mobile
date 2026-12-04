import { Linking } from 'react-native';
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer';

import type { TerminalPalette } from '@/constants/app-theme';

import { ChatMarkdown } from './chat-markdown';

const palette = { foreground: '#fff', grey: '#444444', blue: '#00f' } as TerminalPalette;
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
