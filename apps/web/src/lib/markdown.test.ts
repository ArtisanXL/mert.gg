import { describe, it, expect } from 'vitest';
import { renderMarkdown, calculateReadingTime } from './markdown';

describe('renderMarkdown', () => {
  it('renders headings with slugged ids and collects them for the TOC', () => {
    const { headings } = renderMarkdown('## First Section\n\nSome text.\n\n## Second Section\n\nMore text.');
    expect(headings).toEqual([
      { id: 'first-section', label: 'First Section' },
      { id: 'second-section', label: 'Second Section' },
    ]);
  });

  it('embeds the same id in the rendered heading html', () => {
    const { blocks } = renderMarkdown('## First Section');
    expect(blocks).toEqual([
      { type: 'html', html: expect.stringContaining('id="first-section"') },
    ]);
  });

  it('extracts fenced code blocks as separate escaped code blocks between html blocks', () => {
    const { blocks } = renderMarkdown('Text before.\n\n```javascript\nconst x = 1 < 2;\n```\n\nText after.');
    expect(blocks).toEqual([
      { type: 'html', html: '<p>Text before.</p>\n' },
      { type: 'code', lang: 'javascript', code: 'const x = 1 &lt; 2;' },
      { type: 'html', html: '<p>Text after.</p>\n' },
    ]);
  });
});

describe('calculateReadingTime', () => {
  it('rounds to nearest minute at ~200 words per minute', () => {
    const words = Array.from({ length: 400 }, () => 'word').join(' ');
    expect(calculateReadingTime(words)).toBe(2);
  });

  it('returns at least 1 minute for very short content', () => {
    expect(calculateReadingTime('a few words')).toBe(1);
  });
});
