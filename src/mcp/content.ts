/** What the MCP tools read from D1. Unlike `src/lib/store.ts`, this includes drafts and both languages. */
import type { Locale } from "~/i18n";
import type { Status } from "~/lib/save-post";
import { SCHEDULE_JSON, toShownSchedule } from "~/lib/schedules";
import { isInTopic, type Topic } from "~/lib/topics";

interface PostRow {
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  status: Status;
  translation_key: string | null;
  is_featured: number;
  noindex: number;
  canonical_url: string | null;
  image: string | null;
  published_at: string | null;
  revised_at: string | null;
  revision: number;
  word_count: number;
  tags: string;
  schedule: string | null;
}

interface TopicRow {
  slug: string;
  match_all: string;
  match_any: string;
  texts: string;
}

const POST_FIELDS = `p.locale, p.slug, p.title, p.description, p.status, p.translation_key, p.is_featured, p.noindex,
  p.canonical_url, p.image, p.published_at, p.revised_at, p.revision, p.word_count,
  (SELECT json_group_array(t.slug ORDER BY pt.position)
     FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id) AS tags,
  ${SCHEDULE_JSON} AS schedule`;

const toPost = (row: PostRow) => ({
  locale: row.locale,
  slug: row.slug,
  title: row.title,
  description: row.description,
  status: row.status,
  tags: JSON.parse(row.tags) as string[],
  translationKey: row.translation_key,
  featured: row.is_featured === 1,
  noindex: row.noindex === 1,
  canonical: row.canonical_url,
  image: row.image,
  publishedAt: row.published_at,
  revisedAt: row.revised_at,
  revision: row.revision,
  wordCount: row.word_count,
  ...(row.schedule ? { schedule: toShownSchedule(row.schedule) } : {}),
});

export async function listPosts(db: D1Database, filter: { locale?: Locale; status?: Status; tag?: string }) {
  const { results } = await db
    .prepare(
      `SELECT ${POST_FIELDS} FROM posts p
        WHERE (?1 IS NULL OR p.locale = ?1) AND (?2 IS NULL OR p.status = ?2)
          AND (?3 IS NULL OR EXISTS (SELECT 1 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
                                      WHERE pt.post_id = p.id AND t.slug = ?3))
        ORDER BY p.status, p.published_at DESC, p.locale, p.slug`,
    )
    .bind(filter.locale ?? null, filter.status ?? null, filter.tag ?? null)
    .all<PostRow>();
  return results.map(toPost);
}

export const getCounterpart = (db: D1Database, locale: Locale, slug: string) =>
  db
    .prepare(
      `SELECT c.locale, c.slug, c.status, c.revision FROM posts p JOIN posts c ON c.translation_key = p.translation_key AND c.locale <> p.locale
        WHERE p.locale = ? AND p.slug = ?`,
    )
    .bind(locale, slug)
    .first<{ locale: Locale; slug: string; status: Status; revision: number }>();

export async function getPost(db: D1Database, locale: Locale, slug: string) {
  const row = await db
    .prepare(`SELECT ${POST_FIELDS}, p.content_md FROM posts p WHERE p.locale = ? AND p.slug = ?`)
    .bind(locale, slug)
    .first<PostRow & { content_md: string }>();
  if (!row) return undefined;
  return { ...toPost(row), counterpart: await getCounterpart(db, locale, slug), markdown: row.content_md };
}

export async function listPages(db: D1Database) {
  const { results } = await db
    .prepare("SELECT slug, json_group_array(locale ORDER BY locale) AS locales FROM pages GROUP BY slug ORDER BY slug")
    .all<{ slug: string; locales: string }>();
  return results.map(({ slug, locales }) => ({ slug, locales: JSON.parse(locales) as Locale[] }));
}

export async function getPage(db: D1Database, locale: Locale, slug: string): Promise<unknown> {
  const body = await db
    .prepare("SELECT body FROM pages WHERE locale = ? AND slug = ?")
    .bind(locale, slug)
    .first<string>("body");
  return body === null ? undefined : JSON.parse(body);
}

export async function listTopics(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT t.slug, t.match_all, t.match_any,
              (SELECT json_group_object(x.locale, json_object('title', x.title, 'description', x.description, 'intro', x.intro))
                 FROM topic_texts x WHERE x.topic_slug = t.slug) AS texts
         FROM topics t ORDER BY t.position`,
    )
    .all<TopicRow>();
  return results.map((row) => ({
    slug: row.slug,
    matchAll: JSON.parse(row.match_all) as string[],
    matchAny: JSON.parse(row.match_any) as string[],
    texts: JSON.parse(row.texts) as Record<Locale, { title: string; description: string; intro: string }>,
  }));
}

/** Addresses of the published posts in each of the given topics. */
export async function publishedIn<T extends Pick<Topic, "matchAll" | "matchAny">[]>(db: D1Database, ...topics: T) {
  const { results } = await db
    .prepare(
      `SELECT p.locale || '/' || p.slug AS address,
              (SELECT json_group_array(json_object('slug', t.slug)) FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id) AS tags
         FROM posts p WHERE p.status = 'published' ORDER BY address`,
    )
    .all<{ address: string; tags: string }>();
  return topics.map((topic) =>
    results.filter(({ tags }) => isInTopic({ tags: JSON.parse(tags) }, topic)).map(({ address }) => address),
  ) as { [K in keyof T]: string[] };
}

export async function listTags(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT t.slug, t.label_tr AS tr, t.label_en AS en, count(pt.post_id) AS posts
         FROM tags t LEFT JOIN post_tags pt ON pt.tag_id = t.id GROUP BY t.id ORDER BY t.slug`,
    )
    .all<{ slug: string; tr: string; en: string; posts: number }>();
  return results;
}
