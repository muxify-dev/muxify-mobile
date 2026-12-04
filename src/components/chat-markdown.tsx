import { marked, type Token, type Tokens } from 'marked';
import { memo, type ReactNode, useMemo } from 'react';
import { Linking, Text, View } from 'react-native';

import { SelectableText } from './selectable-text';

import type { TerminalPalette } from '@/constants/app-theme';

interface Ctx {
  fg: string;
  border: string;
  codeBg: string;
  link: string;
  onLink: (url: string) => void;
}

function inline(tokens: Token[] | undefined, ctx: Ctx, key = ''): ReactNode[] {
  return (tokens ?? []).map((t, i) => {
    const k = `${key}${i}`;
    switch (t.type) {
      case 'strong':
        return <Text key={k} style={{ fontWeight: '700' }}>{inline((t as Tokens.Strong).tokens, ctx, k)}</Text>;
      case 'em':
        return <Text key={k} style={{ fontStyle: 'italic' }}>{inline((t as Tokens.Em).tokens, ctx, k)}</Text>;
      case 'del':
        return <Text key={k} style={{ textDecorationLine: 'line-through' }}>{inline((t as Tokens.Del).tokens, ctx, k)}</Text>;
      case 'codespan':
        return <Text key={k} style={{ fontFamily: 'Menlo', backgroundColor: ctx.codeBg }}>{(t as Tokens.Codespan).text}</Text>;
      case 'link':
        return (
          <Text key={k} style={{ color: ctx.link, textDecorationLine: 'underline' }} onPress={() => ctx.onLink((t as Tokens.Link).href)}>
            {inline((t as Tokens.Link).tokens, ctx, k)}
          </Text>
        );
      case 'br':
        return '\n';
      case 'text': {
        const tt = t as Tokens.Text;
        return tt.tokens ? <Text key={k}>{inline(tt.tokens, ctx, k)}</Text> : tt.text;
      }
      case 'escape':
        return (t as Tokens.Escape).text;
      default:
        return (t as { raw: string }).raw;
    }
  });
}

function blocks(tokens: Token[], ctx: Ctx, key = ''): ReactNode[] {
  const c = { fg: ctx.fg, border: ctx.border, codeBg: ctx.codeBg };
  return tokens.map((t, i) => {
    const k = `${key}${i}`;
    switch (t.type) {
      case 'heading': {
        const h = t as Tokens.Heading;
        const size = [0, 24, 21, 18, 16, 15, 15][h.depth];
        return <SelectableText key={k} style={{ color: c.fg, fontSize: size, fontWeight: '700', marginTop: 8 }}>{inline(h.tokens, ctx, k)}</SelectableText>;
      }
      case 'paragraph':
        return <SelectableText key={k} style={{ color: c.fg, fontSize: 16, lineHeight: 23, marginTop: 6 }}>{inline((t as Tokens.Paragraph).tokens, ctx, k)}</SelectableText>;
      case 'code':
        return (
          <View key={k} style={{ backgroundColor: c.codeBg, borderRadius: 6, padding: 8, marginTop: 6 }}>
            <SelectableText style={{ color: c.fg, fontFamily: 'Menlo', fontSize: 13 }}>{(t as Tokens.Code).text}</SelectableText>
          </View>
        );
      case 'blockquote':
        return (
          <View key={k} style={{ borderLeftWidth: 3, borderColor: c.border, paddingLeft: 8, marginTop: 6 }}>
            {blocks((t as Tokens.Blockquote).tokens, ctx, k)}
          </View>
        );
      case 'list': {
        const l = t as Tokens.List;
        return (
          <View key={k} style={{ marginTop: 6 }}>
            {l.items.map((item, j) => (
              <View key={`${k}-${j}`} style={{ flexDirection: 'row' }}>
                <Text style={{ color: c.fg, fontSize: 15, width: 22 }}>{l.ordered ? `${Number(l.start || 1) + j}.` : '•'}</Text>
                <View style={{ flex: 1 }}>{blocks(item.tokens, ctx, `${k}-${j}`)}</View>
              </View>
            ))}
          </View>
        );
      }
      case 'table': {
        const tb = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[], bold: boolean, rk: string) => (
          <View key={rk} style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: c.border }}>
            {cells.map((cell, j) => (
              <SelectableText key={j} style={{ flex: 1, color: c.fg, fontSize: 13, padding: 4, textAlign: tb.align[j] ?? 'left', fontWeight: bold ? '700' : '400' }}>
                {inline(cell.tokens, ctx, `${rk}-${j}`)}
              </SelectableText>
            ))}
          </View>
        );
        return (
          <View key={k} style={{ borderWidth: 1, borderColor: c.border, marginTop: 6 }}>
            {row(tb.header, true, `${k}h`)}
            {tb.rows.map((r, j) => row(r, false, `${k}r${j}`))}
          </View>
        );
      }
      case 'hr':
        return <View key={k} style={{ height: 1, backgroundColor: c.border, marginTop: 8 }} />;
      case 'space':
        return null;
      case 'text': {
        const tt = t as Tokens.Text;
        return <SelectableText key={k} style={{ color: c.fg, fontSize: 15 }}>{tt.tokens ? inline(tt.tokens, ctx, k) : tt.text}</SelectableText>;
      }
      default:
        return <SelectableText key={k} style={{ color: c.fg }}>{(t as { raw: string }).raw}</SelectableText>;
    }
  });
}

/**
 * An assistant Entry's text as formatted markdown, in the Theme's colours:
 * `marked` lexes it and these few components draw the tokens (mobile issue 02,
 * step 0 chose it over a native renderer for its lower main-thread cost).
 */
export const ChatMarkdown = memo(function ChatMarkdown({ text, palette }: { text: string; palette: TerminalPalette }) {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true }), [text]);
  const ctx: Ctx = {
    fg: palette.foreground, border: palette.grey + '88', codeBg: palette.grey + '30', link: palette.blue,
    onLink: (url) => {
      void Linking.openURL(url).catch(() => undefined);
    },
  };
  return <View>{blocks(tokens, ctx)}</View>;
});
