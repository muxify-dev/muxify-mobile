import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { marked, type Token, type Tokens } from 'marked';
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View, type ColorValue } from 'react-native';

import { SelectableText } from './selectable-text';

import { CHAT_COLOURS } from '@/constants/app-theme';
import { systemClock, type Clock, type Timer } from '@/lib/clock';

interface Ctx {
  fg: ColorValue;
  border: ColorValue;
  codeBg: ColorValue;
  dim: ColorValue;
  link: ColorValue;
  clock: Clock;
  onLink: (url: string) => void;
}

/** How long the copy icon shows its check after a copy. */
export const COPIED_MS = 1000;

/**
 * A fenced code block with a copy icon at its top right. The icon has a column
 * of its own, so it never covers the code. A tap puts the code on the
 * clipboard, without the fence and the language tag, and shows a check for
 * `COPIED_MS`.
 */
function CodeBlock({ code, ctx }: { code: string; ctx: Ctx }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<Timer | null>(null);
  const { clock } = ctx;
  useEffect(() => () => clock.cancel(timer.current), [clock]);
  const copy = () => {
    void Clipboard.setStringAsync(code).then(() => {
      clock.cancel(timer.current);
      setCopied(true);
      timer.current = clock.after(COPIED_MS, () => setCopied(false));
    }, () => undefined);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', backgroundColor: ctx.codeBg, borderRadius: 6, padding: 8, marginTop: 6 }}>
      <SelectableText style={{ flex: 1, color: ctx.fg, fontFamily: 'Menlo', fontSize: 13 }}>{code}</SelectableText>
      <Pressable
        onPress={copy}
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Copied' : 'Copy code'}
        hitSlop={10}
        style={{ marginLeft: 8 }}
        testID="code-block-copy">
        <SymbolView name={copied ? 'checkmark' : 'doc.on.doc'} tintColor={ctx.dim} size={14} />
      </Pressable>
    </View>
  );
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
        return <CodeBlock key={k} code={(t as Tokens.Code).text} ctx={ctx} />;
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
 * An assistant Entry's text as formatted markdown, in the Chat View's colours:
 * `marked` lexes it and these few components draw the tokens (mobile issue 02,
 * step 0 chose it over a native renderer for its lower main-thread cost).
 */
export const ChatMarkdown = memo(function ChatMarkdown({ text, onLink, clock = systemClock }: {
  text: string;
  /** Opens a tapped link (ADR 0061). */
  onLink: (url: string) => void;
  clock?: Clock;
}) {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true }), [text]);
  const ctx: Ctx = {
    fg: CHAT_COLOURS.label, border: CHAT_COLOURS.separator, codeBg: CHAT_COLOURS.fill, dim: CHAT_COLOURS.secondaryLabel, link: CHAT_COLOURS.accent, clock, onLink };
  return <View>{blocks(tokens, ctx)}</View>;
});
