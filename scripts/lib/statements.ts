/** Turns content into SQL. Every statement can run again without changing what the content says. */
import type { Content } from "./content.ts";

export interface Statement {
  sql: string;
  /** One JSON document per statement: D1's API takes only strings as parameters. */
  params: [string];
}

const statement = (sql: string, value: unknown): Statement => ({
  sql: sql.replace(/\s+/g, " ").trim(),
  params: [JSON.stringify(value)],
});

const field = (name: string) => `json_extract(?1, '$.${name}')`;

export function toStatements({ posts, tags, topics, pages }: Content): Statement[] {
  return [
    ...tags.map((tag) =>
      statement(
        `INSERT INTO tags (slug, label_tr, label_en) VALUES (${field("slug")}, ${field("tr")}, ${field("en")})
         ON CONFLICT (slug) DO UPDATE SET label_tr = excluded.label_tr, label_en = excluded.label_en,
           revision = tags.revision + 1`,
        tag,
      ),
    ),
    ...posts.flatMap((post) => [
      statement(
        `INSERT INTO posts (locale, slug, translation_key, title, description, content_md, content_html,
                            word_count, status, is_featured, noindex, canonical_url, image, published_at, revised_at,
                            first_published_at)
         VALUES (${[
           "locale", "slug", "translationKey", "title", "description", "markdown", "html",
           "wordCount", "status", "featured", "noindex", "canonical", "image", "publishedAt", "revisedAt",
         ].map(field).join(", ")},
           iif(${field("status")} = 'published', ${field("publishedAt")}, NULL))
         ON CONFLICT (locale, slug) DO UPDATE SET
           translation_key = excluded.translation_key, title = excluded.title, description = excluded.description,
           content_md = excluded.content_md, content_html = excluded.content_html, word_count = excluded.word_count,
           status = excluded.status, is_featured = excluded.is_featured, noindex = excluded.noindex,
           canonical_url = excluded.canonical_url, image = excluded.image, published_at = excluded.published_at,
           revised_at = excluded.revised_at,
           first_published_at = coalesce(posts.first_published_at, excluded.first_published_at),
           revision = posts.revision + 1, updated_at = CURRENT_TIMESTAMP`,
        post,
      ),
      statement(
        `DELETE FROM post_tags WHERE post_id =
           (SELECT id FROM posts WHERE locale = ${field("locale")} AND slug = ${field("slug")})`,
        { locale: post.locale, slug: post.slug },
      ),
      statement(
        `INSERT INTO post_tags (post_id, tag_id, position)
         SELECT p.id, t.id, tag.key FROM json_each(?1, '$.tags') tag JOIN tags t ON t.slug = tag.value
           JOIN posts p ON p.locale = ${field("locale")} AND p.slug = ${field("slug")}`,
        { locale: post.locale, slug: post.slug, tags: post.tags },
      ),
    ]),
    ...topics.flatMap((topic, position) => [
      statement(
        `INSERT INTO topics (slug, position, match_all, match_any)
         VALUES (${field("slug")}, ${field("position")}, ${field("match.all")}, ${field("match.any")})
         ON CONFLICT (slug) DO UPDATE SET position = excluded.position,
           match_all = excluded.match_all, match_any = excluded.match_any,
           revision = topics.revision + 1`,
        { slug: topic.slug, position, match: topic.match },
      ),
      ...(["tr", "en"] as const).map((locale) =>
        statement(
          `INSERT INTO topic_texts (topic_slug, locale, title, description, intro)
           VALUES (${["slug", "locale", "title", "descriptionMeta", "intro"].map(field).join(", ")})
           ON CONFLICT (topic_slug, locale) DO UPDATE SET title = excluded.title,
             description = excluded.description, intro = excluded.intro`,
          { slug: topic.slug, locale, ...topic[locale] },
        ),
      ),
    ]),
    ...pages.map((page) =>
      statement(
        `INSERT INTO pages (locale, slug, body) VALUES (${field("locale")}, ${field("slug")}, ${field("body")})
         ON CONFLICT (locale, slug) DO UPDATE SET body = excluded.body, revision = pages.revision + 1,
           updated_at = CURRENT_TIMESTAMP`,
        page,
      ),
    ),
  ];
}

/** Statements that remove what is in D1 but no longer in the files. */
export function pruneStatements({ posts, tags, topics, pages }: Content): Statement[] {
  const names = (items: Array<{ locale: string; slug: string }>) =>
    items.map(({ locale, slug }) => `${locale}/${slug}`);
  const missing = "NOT IN (SELECT value FROM json_each(?1))";
  return [
    statement(`DELETE FROM posts WHERE locale || '/' || slug ${missing}`, names(posts)),
    statement(`DELETE FROM pages WHERE locale || '/' || slug ${missing}`, names(pages)),
    statement(`DELETE FROM topics WHERE slug ${missing}`, topics.map((t) => t.slug)),
    statement(`DELETE FROM tags WHERE slug ${missing}`, tags.map((t) => t.slug)),
  ];
}

/** Groups statements so that each group fits on one command line. */
export function chunk(statements: Statement[], maxBytes = 90_000): Statement[][] {
  let current: Statement[] = [];
  const chunks = [current];
  let size = 0;
  for (const item of statements) {
    const bytes = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (current.length > 0 && size + bytes > maxBytes) {
      current = [];
      chunks.push(current);
      size = 0;
    }
    current.push(item);
    size += bytes;
  }
  return chunks;
}
