/**
 * Everything the pages read from D1. One store lives for one request (see
 * `src/middleware.ts`), so the header, footer and page body can ask for the
 * same thing without querying twice.
 */
import type { Locale } from "~/i18n";
import type { Post, Tag } from "~/lib/posts";
import type { Topic } from "~/lib/topics";

/** Shape of each page's copy, taken from the sample, which has every field. */
interface PageCopy {
  home: typeof import("../../sample-content/pages/tr/home.json");
  about: typeof import("../../sample-content/pages/tr/about.json");
  cv: typeof import("../../sample-content/pages/tr/cv.json");
  colophon: typeof import("../../sample-content/pages/tr/colophon.json");
}

interface PostRow {
  id: number;
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  translation_key: string | null;
  canonical_url: string | null;
  image: string | null;
  is_featured: number;
  noindex: number;
  word_count: number;
  shown_at: string;
  revised_at: string | null;
  tags: string;
}

interface TopicRow {
  slug: string;
  match_all: string;
  match_any: string;
  title: string;
  description: string;
  intro: string;
}

const labelColumn: Record<Locale, string> = { tr: "label_tr", en: "label_en" };

const PUBLISHED = { condition: "p.status = 'published'", date: "p.published_at" };

/** One draft among the published posts. When it was never published it is dated `?3`: publishing it sets the date. */
const WITH_DRAFT = {
  condition: "(p.status = 'published' OR p.slug = ?2)",
  date: "iif(p.status = 'draft' AND p.first_published_at IS NULL, ?3, p.published_at)",
};

const postsSql = (locale: Locale, { condition, date }: typeof PUBLISHED) => `
  SELECT p.id, p.locale, p.slug, p.title, p.description, p.translation_key,
         p.canonical_url, p.image, p.is_featured, p.noindex, p.word_count,
         ${date} AS shown_at, p.revised_at,
         (SELECT json_group_array(json_object('slug', t.slug, 'label', t.${labelColumn[locale]}) ORDER BY pt.position)
            FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
           WHERE pt.post_id = p.id) AS tags
    FROM posts p
   WHERE p.locale = ?1 AND ${condition}
   ORDER BY shown_at DESC, p.slug`;

function toPost(row: PostRow): Post {
  return {
    id: row.id,
    locale: row.locale,
    slug: row.slug,
    title: row.title,
    description: row.description,
    pubDate: new Date(row.shown_at),
    updatedDate: row.revised_at ? new Date(row.revised_at) : undefined,
    tags: JSON.parse(row.tags) as Tag[],
    featured: row.is_featured === 1,
    noindex: row.noindex === 1,
    canonical: row.canonical_url ?? undefined,
    image: row.image ?? undefined,
    translationKey: row.translation_key ?? undefined,
    wordCount: row.word_count,
  };
}

export function createStore(db: D1Database) {
  const pending = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    let result = pending.get(key) as Promise<T> | undefined;
    if (!result) {
      result = load();
      pending.set(key, result);
    }
    return result;
  };

  return {
    /** Published posts, newest first. */
    posts: (locale: Locale): Promise<Post[]> =>
      once(`posts:${locale}`, async () => {
        const { results } = await db.prepare(postsSql(locale, PUBLISHED)).bind(locale).all<PostRow>();
        return results.map(toPost);
      }),

    /** Only for the preview: the published posts and one more, where it would be if it was published now. */
    postsWithDraft: async (locale: Locale, slug: string, now = new Date()): Promise<Post[]> => {
      const { results } = await db
        .prepare(postsSql(locale, WITH_DRAFT))
        .bind(locale, slug, now.toISOString())
        .all<PostRow>();
      return results.map(toPost);
    },

    /** Rendered body of one post. Kept out of `posts()` so lists stay small. */
    postHtml: async (id: number): Promise<string> =>
      (await db.prepare("SELECT content_html FROM posts WHERE id = ?").bind(id).first<string>(
        "content_html",
      )) ?? "",

    topics: (locale: Locale): Promise<Topic[]> =>
      once(`topics:${locale}`, async () => {
        const { results } = await db
          .prepare(
            `SELECT t.slug, t.match_all, t.match_any, x.title, x.description, x.intro
               FROM topics t JOIN topic_texts x ON x.topic_slug = t.slug
              WHERE x.locale = ? ORDER BY t.position`,
          )
          .bind(locale)
          .all<TopicRow>();
        return results.map((row) => ({
          slug: row.slug,
          title: row.title,
          description: row.description,
          intro: row.intro,
          matchAll: JSON.parse(row.match_all),
          matchAny: JSON.parse(row.match_any),
        }));
      }),

    /** Copy of a hand-written page, with `{name}`-style placeholders filled in. */
    page: async <S extends keyof PageCopy>(
      locale: Locale,
      slug: S,
      values: Record<string, string> = {},
    ): Promise<PageCopy[S]> => {
      const body = await db
        .prepare("SELECT body FROM pages WHERE locale = ? AND slug = ?")
        .bind(locale, slug)
        .first<string>("body");
      if (!body) throw new Error(`Page "${locale}/${slug}" is not in D1. Run \`pnpm content:import\`.`);
      return JSON.parse(body.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match));
    },
  };
}

export type Store = ReturnType<typeof createStore>;
