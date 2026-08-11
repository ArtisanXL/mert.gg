const REQUIRED_FIELDS = ['slug', 'title', 'excerpt', 'topic', 'tags', 'status'];
const VALID_STATUSES = new Set(['draft', 'published']);

export function validateFrontmatter(data, filename) {
  for (const key of REQUIRED_FIELDS) {
    if (data[key] === undefined || data[key] === null || data[key] === '') {
      throw new Error(`${filename}: eksik frontmatter alanı "${key}"`);
    }
  }
  if (!VALID_STATUSES.has(data.status)) {
    throw new Error(`${filename}: geçersiz status "${data.status}" (draft|published olmalı)`);
  }
  if (!Array.isArray(data.tags) || data.tags.length === 0) {
    throw new Error(`${filename}: tags boş olamaz`);
  }
  if (data.status === 'published') {
    if (typeof data.published_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.published_at)) {
      throw new Error(`${filename}: published_at eksik veya geçersiz (YYYY-MM-DD formatında olmalı)`);
    }
  }
  return data;
}

export function slugifyTag(tagName) {
  return tagName
    .toLowerCase()
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}
