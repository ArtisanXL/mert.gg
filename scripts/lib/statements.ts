/** Turns content into SQL. Every statement can run again without changing what the content says. */
import type { Content, DeletedSource } from "./content.ts";

export interface Statement {
  sql: string;
  /** At most one JSON document per statement: D1's API takes only strings as parameters. */
  params: [string] | [];
}

const statement = (sql: string, value: unknown): Statement => ({
  sql: sql.replace(/\s+/g, " ").trim(),
  params: [JSON.stringify(value)],
});

const field = (name: string) => `json_extract(?1, '$.${name}')`;

/**
 * Posts and tags are listed under their id, and the local database gives out its own.
 * A negative one is never given out, so what is brought back can't meet another post.
 */
const localSubject = ({ kind, subject }: DeletedSource) => (kind === "topic" ? subject : String(-Math.abs(Number(subject))));

/** The list becomes the one in the files. A post that is in the local database is not listed as deleted. */
const deletedStatements = (deleted: DeletedSource[]): Statement[] => [
  { sql: "DELETE FROM deleted_content", params: [] },
  ...deleted.flatMap((item) => {
    const { kind, address, revision, wasPublished, deletedAt, body } = item;
    const subject = localSubject(item);
    return [
      statement(
        `INSERT INTO previous_copies (kind, subject, body, created_at)
         SELECT ${["kind", "subject", "body", "deletedAt"].map(field).join(", ")}
          WHERE NOT EXISTS (SELECT 1 FROM previous_copies WHERE kind = ${field("kind")}
            AND subject = ${field("subject")} AND created_at = ${field("deletedAt")} AND body = ${field("body")})`,
        { kind, subject, body, deletedAt },
      ),
      statement(
        `INSERT INTO deleted_content (kind, subject, address, revision, copy, was_published)
         SELECT ${["kind", "subject", "address", "revision"].map(field).join(", ")},
                (SELECT max(id) FROM previous_copies WHERE kind = ${field("kind")}
                    AND subject = ${field("subject")} AND created_at = ${field("deletedAt")} AND body = ${field("body")}),
                ${field("wasPublished")}
          WHERE NOT (${field("kind")} = 'post' AND EXISTS (SELECT 1 FROM posts
            WHERE id = CAST(${field("subject")} AS INTEGER)
               OR ${field("wasPublished")} AND locale || '/' || slug = ${field("address")}))`,
        { kind, subject, address, revision, wasPublished, deletedAt, body },
      ),
    ];
  }),
];

export function toStatements({ posts, tags, topics, pages, pictures, deleted }: Content): Statement[] {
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
           coalesce(${field("firstPublishedAt")}, iif(${field("status")} = 'published', ${field("publishedAt")}, NULL)))
         ON CONFLICT (locale, slug) DO UPDATE SET
           translation_key = excluded.translation_key, title = excluded.title, description = excluded.description,
           content_md = excluded.content_md, content_html = excluded.content_html, word_count = excluded.word_count,
           status = excluded.status, is_featured = excluded.is_featured, noindex = excluded.noindex,
           canonical_url = excluded.canonical_url, image = excluded.image, published_at = excluded.published_at,
           revised_at = excluded.revised_at,
           first_published_at = coalesce(${field("firstPublishedAt")}, posts.first_published_at, excluded.first_published_at),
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
    ...pictures.map((picture) =>
      statement(
        `INSERT INTO pictures (address, width, height, file_name, created_at)
         VALUES (${["address", "width", "height", "fileName", "storedAt"].map(field).join(", ")})
         ON CONFLICT (address) DO UPDATE SET width = excluded.width, height = excluded.height,
           file_name = excluded.file_name, created_at = excluded.created_at`,
        picture,
      ),
    ),
    ...deletedStatements(deleted),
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
