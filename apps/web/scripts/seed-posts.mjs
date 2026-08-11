#!/usr/bin/env node
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { validateFrontmatter, slugifyTag } from './lib/frontmatter.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const postsDir = join(__dirname, '..', 'content', 'posts');
const outFile = join(__dirname, '..', '.seed-posts.sql');

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function buildStatements(files) {
  const statements = [];

  for (const filename of files) {
    const raw = readFileSync(join(postsDir, filename), 'utf-8');
    const { data, content } = matter(raw);
    validateFrontmatter(data, filename);

    const isFeatured = data.is_featured ? 1 : 0;
    const publishedAt = data.published_at ? sqlString(data.published_at) : 'NULL';

    statements.push(`
INSERT INTO posts (slug, title, excerpt, content_md, status, is_featured, topic, published_at, updated_at)
VALUES (${sqlString(data.slug)}, ${sqlString(data.title)}, ${sqlString(data.excerpt)}, ${sqlString(content.trim())}, ${sqlString(data.status)}, ${isFeatured}, ${sqlString(data.topic)}, ${publishedAt}, CURRENT_TIMESTAMP)
ON CONFLICT(slug) DO UPDATE SET
  title = excluded.title,
  excerpt = excluded.excerpt,
  content_md = excluded.content_md,
  status = excluded.status,
  is_featured = excluded.is_featured,
  topic = excluded.topic,
  published_at = excluded.published_at,
  updated_at = CURRENT_TIMESTAMP;`.trim());

    for (const tagName of data.tags) {
      const tagSlug = slugifyTag(tagName);

      statements.push(
        `INSERT INTO tags (name, slug) VALUES (${sqlString(tagName)}, ${sqlString(tagSlug)}) ON CONFLICT(name) DO NOTHING;`
      );

      statements.push(`
INSERT INTO post_tags (post_id, tag_id)
SELECT p.id, t.id FROM posts p, tags t
WHERE p.slug = ${sqlString(data.slug)} AND t.name = ${sqlString(tagName)}
ON CONFLICT DO NOTHING;`.trim());
    }
  }

  return statements;
}

const files = readdirSync(postsDir).filter((f) => f.endsWith('.md'));
if (files.length === 0) {
  throw new Error(`${postsDir} içinde .md dosyası bulunamadı`);
}

const statements = buildStatements(files);
writeFileSync(outFile, statements.join('\n\n') + '\n', 'utf-8');
console.log(`${statements.length} SQL statement ${outFile} dosyasına yazıldı.`);
