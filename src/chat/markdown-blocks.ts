import { marked, type Token, type Tokens } from 'marked';

import { safariCanOpen } from '@/browser/link-actions';

import type { Block, Mark, Span } from './chat-list-contract';

/** The link fields of a span: the link, and `local` when Safari cannot open it, so its menu has Open in Safari off. */
export function linkFields(url: string): Pick<Span, 'link' | 'local'> {
  return safariCanOpen(url) ? { link: url } : { link: url, local: true };
}

/**
 * An assistant text as the block model of the Row Contract (D1 of ADR 0072).
 * `marked` lexes it with GFM, as `ChatMarkdown` does, and each token maps to a
 * block or to styled spans. A token the model has no kind for keeps its raw
 * text, as `ChatMarkdown` draws it.
 */
export function markdownBlocks(text: string): Block[] {
  return toBlocks(marked.lexer(text, { gfm: true }));
}

function toBlocks(tokens: readonly Token[]): Block[] {
  return tokens.flatMap((t): Block[] => {
    switch (t.type) {
      case 'space':
        return [];
      case 'heading': {
        const h = t as Tokens.Heading;
        return [{ kind: 'heading', level: Math.min(6, Math.max(1, h.depth)) as 1 | 2 | 3 | 4 | 5 | 6, spans: toSpans(h.tokens) }];
      }
      case 'paragraph':
        return [{ kind: 'paragraph', spans: toSpans((t as Tokens.Paragraph).tokens) }];
      case 'text': {
        const tt = t as Tokens.Text;
        return [{ kind: 'paragraph', spans: tt.tokens ? toSpans(tt.tokens) : [{ text: tt.text }] }];
      }
      case 'code': {
        const c = t as Tokens.Code;
        return [c.lang ? { kind: 'code', text: c.text, lang: c.lang } : { kind: 'code', text: c.text }];
      }
      case 'blockquote':
        return [{ kind: 'quote', blocks: toBlocks((t as Tokens.Blockquote).tokens) }];
      case 'list': {
        const l = t as Tokens.List;
        return [{ kind: 'list', ordered: l.ordered, start: l.ordered ? Number(l.start || 1) : 1, items: l.items.map((item) => toBlocks(item.tokens)) }];
      }
      case 'table': {
        const tb = t as Tokens.Table;
        return [{
          kind: 'table',
          align: tb.align.map((a) => a ?? null),
          head: tb.header.map((cell) => toSpans(cell.tokens)),
          rows: tb.rows.map((row) => row.map((cell) => toSpans(cell.tokens))),
        }];
      }
      case 'hr':
        return [{ kind: 'rule' }];
      default:
        return [{ kind: 'paragraph', spans: [{ text: (t as { raw: string }).raw }] }];
    }
  });
}

interface Style {
  marks: readonly Mark[];
  link?: string;
}

const PLAIN: Style = { marks: [] };

/** The inline tokens as spans, with the next span joined to the last when both have the same style. */
function toSpans(tokens: readonly Token[] | undefined): Span[] {
  const spans: Span[] = [];
  for (const span of inline(tokens, PLAIN)) {
    const last = spans[spans.length - 1];
    if (last !== undefined && sameStyle(last, span)) last.text += span.text;
    else spans.push(span);
  }
  return spans;
}

function inline(tokens: readonly Token[] | undefined, style: Style): Span[] {
  return (tokens ?? []).flatMap((t): Span[] => {
    switch (t.type) {
      case 'strong':
        return inline((t as Tokens.Strong).tokens, withMark(style, 'bold'));
      case 'em':
        return inline((t as Tokens.Em).tokens, withMark(style, 'italic'));
      case 'del':
        return inline((t as Tokens.Del).tokens, withMark(style, 'strike'));
      case 'codespan':
        return [span((t as Tokens.Codespan).text, withMark(style, 'code'))];
      case 'link':
        return inline((t as Tokens.Link).tokens, { ...style, link: (t as Tokens.Link).href });
      case 'br':
        return [span('\n', style)];
      case 'text': {
        const tt = t as Tokens.Text;
        return tt.tokens ? inline(tt.tokens, style) : [span(tt.text, style)];
      }
      case 'escape':
        return [span((t as Tokens.Escape).text, style)];
      default:
        return [span((t as { raw: string }).raw, style)];
    }
  });
}

function withMark(style: Style, mark: Mark): Style {
  return style.marks.includes(mark) ? style : { ...style, marks: [...style.marks, mark] };
}

/** A span with only the fields its style uses, so the wire has no empty `marks` and no absent `link`. */
function span(text: string, { marks, link }: Style): Span {
  const out: Span = { text };
  if (marks.length > 0) out.marks = [...marks];
  if (link !== undefined) Object.assign(out, linkFields(link));
  return out;
}

function sameStyle(a: Span, b: Span): boolean {
  const am = a.marks ?? [];
  const bm = b.marks ?? [];
  return a.link === b.link && am.length === bm.length && am.every((mark) => bm.includes(mark));
}
