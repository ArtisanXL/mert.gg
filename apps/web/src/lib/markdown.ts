import { Marked, type Token } from 'marked';
import GithubSlugger from 'github-slugger';

export interface Heading {
  id: string;
  label: string;
}

export type ContentBlock =
  | { type: 'html'; html: string }
  | { type: 'code'; lang: string; code: string };

export interface RenderedMarkdown {
  blocks: ContentBlock[];
  headings: Heading[];
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderMarkdown(markdownSource: string): RenderedMarkdown {
  const slugger = new GithubSlugger();
  const headings: Heading[] = [];

  const marked = new Marked({
    renderer: {
      heading(token) {
        const id = slugger.slug(token.text);
        headings.push({ id, label: token.text });
        const inner = this.parser.parseInline(token.tokens);
        return `<h${token.depth} id="${id}"><span class="hash">#</span>${inner}</h${token.depth}>\n`;
      },
    },
  });

  const tokens = marked.lexer(markdownSource);
  const blocks: ContentBlock[] = [];
  let htmlBuffer: Token[] = [];

  const flushHtmlBuffer = () => {
    if (htmlBuffer.length > 0) {
      blocks.push({ type: 'html', html: marked.parser(htmlBuffer) });
      htmlBuffer = [];
    }
  };

  for (const token of tokens) {
    if (token.type === 'code') {
      flushHtmlBuffer();
      blocks.push({ type: 'code', lang: token.lang || 'text', code: escapeHtml(token.text) });
    } else {
      htmlBuffer.push(token);
    }
  }
  flushHtmlBuffer();

  return { blocks, headings };
}

export function calculateReadingTime(markdownSource: string): number {
  const wordCount = markdownSource.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(wordCount / 200));
}
