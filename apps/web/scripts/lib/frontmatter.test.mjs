import { describe, it, expect } from 'vitest';
import { validateFrontmatter, slugifyTag } from './frontmatter.mjs';

describe('validateFrontmatter', () => {
  const valid = {
    slug: 'kv-redis-yerine',
    title: 'Başlık',
    excerpt: 'Özet',
    topic: 'Laravel × edge',
    tags: ['Cloudflare'],
    status: 'published',
    published_at: '2026-05-17',
  };

  it('returns the data unchanged when all required fields are present', () => {
    expect(validateFrontmatter(valid, 'test.md')).toEqual(valid);
  });

  it('throws when a required field is missing', () => {
    const { slug, ...withoutSlug } = valid;
    expect(() => validateFrontmatter(withoutSlug, 'test.md')).toThrow('eksik frontmatter alanı "slug"');
  });

  it('throws when status is not draft or published', () => {
    expect(() => validateFrontmatter({ ...valid, status: 'live' }, 'test.md')).toThrow('geçersiz status');
  });

  it('throws when tags is empty', () => {
    expect(() => validateFrontmatter({ ...valid, tags: [] }, 'test.md')).toThrow('tags boş olamaz');
  });

  it('throws when status is published but published_at is missing', () => {
    const { published_at, ...withoutDate } = { ...valid, published_at: '2026-05-17' };
    expect(() => validateFrontmatter(withoutDate, 'test.md')).toThrow('published_at eksik veya geçersiz');
  });

  it('throws when published_at is not in YYYY-MM-DD format', () => {
    expect(() => validateFrontmatter({ ...valid, published_at: 'May 17 2026' }, 'test.md')).toThrow('published_at eksik veya geçersiz');
  });
});

describe('slugifyTag', () => {
  it('lowercases and hyphenates multi-word tags', () => {
    expect(slugifyTag('Edge Computing')).toBe('edge-computing');
  });

  it('transliterates Turkish characters', () => {
    expect(slugifyTag('Veritabanı')).toBe('veritabani');
    expect(slugifyTag('Öğütçü')).toBe('ogutcu');
  });
});
