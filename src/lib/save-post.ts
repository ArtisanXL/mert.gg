/**
 * The one way to save a post in the Worker.
 *
 * Every change keeps a previous copy, and the statement that writes it is also
 * the guard: it looks the row up by the revision the caller read. When someone
 * else saved in between it finds nothing, the copy would be NULL, the column
 * refuses that, and D1 undoes the whole batch.
 */
import type { Locale } from "~/i18n";
import { countWords, fieldProblems, linkProblems, slugProblems } from "./content-checks.ts";
import type { Render } from "./markdown.ts";
import type { OgRenderInput } from "./share-image-drawing.ts";
import { shareImageKey, TAGS_ON_IMAGE } from "./share-image.ts";

export interface PostFields {
  slug: string;
  title: string;
  description: string;
  markdown: string;
  tags: string[];
  /** Shared with the counterpart. */
  translationKey: string | null;
  featured: boolean;
  noindex: boolean;
  canonical: string | null;
  image: string | null;
}

export type Status = "draft" | "published";

export type NewDraft = Pick<PostFields, "slug" | "title" | "description" | "markdown"> & Partial<PostFields>;
export type PostChange = Partial<PostFields & { status: Status }>;

/** Which post, and the revision that the change was made from. */
export interface PostRef {
  id: number;
  revision: number;
}

type Outcome = "done" | "failed" | "not needed";

export interface SavedPost extends PostRef {
  locale: Locale;
  slug: string;
  status: Status;
  publishedAt: string | null;
  revisedAt: string | null;
  /** The post is saved even when this failed. */
  shareImage: Outcome;
  /** The post is saved even when this failed. Readers then see the change a little later. */
  pageCache: Outcome;
}

export interface SavingTools {
  db: D1Database;
  images: Pick<R2Bucket, "put">;
  render: Render;
  draw: (input: OgRenderInput) => Promise<Uint8Array<ArrayBuffer>>;
  /** Drops the cached pages. Throws when that fails. */
  clearPages: () => Promise<void>;
  now?: () => Date;
}

export type RefusalReason = "invalid" | "missing" | "changed" | "address taken";

/** Nothing was written. The message says why, for the person who asked for the change. */
export class SaveRefused extends Error {
  override name = "SaveRefused";
  readonly reason: RefusalReason;
  constructor(reason: RefusalReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

/** A post as it is, or as it would be after a change. */
export interface PostState extends PostFields {
  locale: Locale;
  status: Status;
  publishedAt: string | null;
  revisedAt: string | null;
  firstPublishedAt: string | null;
}

const flag = (column: string) => `json(iif(p.${column}, 'true', 'false'))`;

/** A post as one JSON document, for reading it and for its previous copies. */
export const POST_JSON = `json_object(
  'locale', p.locale, 'slug', p.slug, 'title', p.title, 'description', p.description, 'markdown', p.content_md,
  'tags', json((SELECT json_group_array(t.slug ORDER BY pt.position)
                  FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id)),
  'translationKey', p.translation_key, 'featured', ${flag("is_featured")}, 'noindex', ${flag("noindex")},
  'canonical', p.canonical_url, 'image', p.image, 'status', p.status,
  'publishedAt', p.published_at, 'revisedAt', p.revised_at, 'firstPublishedAt', p.first_published_at)`;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function checkFields(post: PostFields): void {
  const { slug, markdown, translationKey, canonical, image, ...rest } = post;
  const optional = Object.entries({ translationKey, canonical, image }).filter(([, value]) => value !== null);
  const problems = fieldProblems({ ...rest, ...Object.fromEntries(optional), draft: true });
  problems.push(...slugProblems(slug));
  if (new Set(post.tags).size !== post.tags.length) problems.push('"tags" has the same tag twice');
  if (markdown.trim() === "") problems.push('"markdown" is empty');
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
}

const fieldsOf = (post: PostFields): PostFields => ({
  slug: post.slug,
  title: post.title,
  description: post.description,
  markdown: post.markdown.trim(),
  tags: post.tags,
  translationKey: post.translationKey,
  featured: post.featured,
  noindex: post.noindex,
  canonical: post.canonical,
  image: post.image,
});

/** Leaves out what the caller didn't name, so that it doesn't replace what is there. */
const named = <T extends object>(change: T) =>
  Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as T;

/** `changed` names what could have been changed by someone else, `taken` the new address. */
function refusal(error: unknown, { changed, taken }: { changed: string; taken: string }): unknown {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("previous_copies.body")) {
    return new SaveRefused("changed", `${changed} was changed in the meantime. Read it again first.`);
  }
  if (message.includes("posts.locale, posts.slug")) {
    return new SaveRefused("address taken", `There is already a post at ${taken}.`);
  }
  return error;
}

export function createPostSaver({ db, images, render, draw, clearPages, now = () => new Date() }: SavingTools) {
  async function checkLinks(locale: Locale, post: PostFields, id: number): Promise<void> {
    const [tags, others] = await Promise.all([
      db.prepare("SELECT slug FROM tags WHERE slug IN (SELECT value FROM json_each(?1))")
        .bind(JSON.stringify(post.tags))
        .all<{ slug: string }>(),
      db.prepare("SELECT slug FROM posts WHERE locale = ?1 AND translation_key = ?2 AND id <> ?3")
        .bind(locale, post.translationKey, id)
        .all<{ slug: string }>(),
    ]);
    const { translationKey } = post;
    const problems = linkProblems(
      [
        ...others.results.map(({ slug }) => ({ locale, slug, tags: [], translationKey })),
        { locale, slug: post.slug, tags: post.tags, translationKey },
      ],
      tags.results,
    );
    if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  }

  const tagStatement = (locale: Locale, { slug, tags }: PostFields) =>
    db
      .prepare(
        `INSERT INTO post_tags (post_id, tag_id, position)
         SELECT p.id, t.id, tag.key FROM json_each(?3) tag JOIN tags t ON t.slug = tag.value
           JOIN posts p ON p.locale = ?1 AND p.slug = ?2`,
      )
      .bind(locale, slug, JSON.stringify(tags));

  async function drawShareImage(locale: Locale, post: PostFields): Promise<Outcome> {
    try {
      const { results } = await db
        .prepare(
          `SELECT t.label_${locale === "tr" ? "tr" : "en"} AS label
             FROM json_each(?1) tag JOIN tags t ON t.slug = tag.value ORDER BY tag.key`,
        )
        .bind(JSON.stringify(post.tags))
        .all<{ label: string }>();
      const png = await draw({ title: post.title, tags: results.map(({ label }) => label), locale });
      await images.put(shareImageKey(locale, post.slug), png, { httpMetadata: { contentType: "image/png" } });
      return "done";
    } catch (error) {
      console.error(error);
      return "failed";
    }
  }

  async function clear(): Promise<Outcome> {
    try {
      await clearPages();
      return "done";
    } catch (error) {
      console.error(error);
      return "failed";
    }
  }

  /** D1 doesn't say which of several new posts was refused. */
  async function takenAddress(posts: { locale: Locale; slug: string }[]): Promise<string> {
    const { results } = await db
      .prepare("SELECT locale || '/' || slug AS address FROM posts WHERE locale || '/' || slug IN (SELECT value FROM json_each(?1))")
      .bind(JSON.stringify(posts.map(({ locale, slug }) => `${locale}/${slug}`)))
      .all<{ address: string }>();
    return results.map(({ address }) => address).join(" and ");
  }

  /** Writes the previous copy, or stops the batch when the post is not at that revision any more. */
  const copyStatement = ({ id, revision }: PostRef) =>
    db
      .prepare(
        `INSERT INTO previous_copies (kind, subject, body)
         VALUES ('post', ?3, (SELECT ${POST_JSON} FROM posts p WHERE p.id = ?1 AND p.revision = ?2))`,
      )
      .bind(id, revision, String(id));

  const linkStatements = (counterpart: PostRef | undefined, translationKey: string | null) =>
    counterpart
      ? [
          copyStatement(counterpart),
          db
            .prepare(
              `UPDATE posts SET translation_key = ?2, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1`,
            )
            .bind(counterpart.id, translationKey),
        ]
      : [];

  /** Stops the batch, with an empty previous copy, when a save at the same time linked another post of this language. */
  const oneCounterpartStatement = (locale: Locale, { translationKey }: PostFields) =>
    db
      .prepare(
        `INSERT INTO previous_copies (kind, subject, body)
         SELECT 'post', '', NULL WHERE (SELECT count(*) FROM posts WHERE translation_key = ?1 AND locale = ?2) > 1`,
      )
      .bind(translationKey, locale);

  async function prepareDraft(locale: Locale, draft: NewDraft) {
    const post = fieldsOf({
      tags: [], translationKey: null, featured: false, noindex: false, canonical: null, image: null,
      ...named(draft),
    });
    checkFields(post);
    await checkLinks(locale, post, 0);
    const { html } = await render(post.markdown);
    return {
      locale,
      slug: post.slug,
      translationKey: post.translationKey,
      insert: db
        .prepare(
          `INSERT INTO posts (locale, slug, title, description, content_md, content_html, word_count,
                              translation_key, is_featured, noindex, canonical_url, image, status)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'draft') RETURNING id`,
        )
        .bind(
          locale, post.slug, post.title, post.description, post.markdown, html, countWords(post.markdown),
          post.translationKey, Number(post.featured), Number(post.noindex), post.canonical, post.image,
        ),
      after: [tagStatement(locale, post), oneCounterpartStatement(locale, post)],
    };
  }

  /**
   * Adds posts that readers don't see yet: all of them or none.
   *
   * `counterpart` is an existing post that gets the translation key of the first one.
   */
  async function createDrafts(
    drafts: { locale: Locale; draft: NewDraft }[],
    { counterpart }: { counterpart?: PostRef } = {},
  ): Promise<SavedPost[]> {
    const prepared = await Promise.all(drafts.map(({ locale, draft }) => prepareDraft(locale, draft)));
    const results = await db
      .batch<{ id: number }>([
        ...prepared.map(({ insert }) => insert),
        ...prepared.flatMap(({ after }) => after),
        ...linkStatements(counterpart, prepared[0]?.translationKey ?? null),
      ])
      .catch(async (error) => {
        throw refusal(error, { changed: "The counterpart", taken: await takenAddress(prepared) });
      });
    return prepared.map(({ locale, slug }, i) => ({
      id: results[i]!.results[0]!.id, revision: 1, locale, slug, status: "draft",
      publishedAt: null, revisedAt: null, shareImage: "not needed", pageCache: "not needed",
    }));
  }

  /** Checks a change and says what it would make of the post. Writes nothing. */
  async function planChange({ id, revision }: PostRef, change: PostChange, { revised }: { revised: boolean }) {
    const row = await db
      .prepare(`SELECT p.revision, ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`)
      .bind(id)
      .first<{ revision: number; body: string }>();
    if (!row) throw new SaveRefused("missing", "There is no such post.");
    const before = JSON.parse(row.body) as PostState;
    const { locale } = before;
    const address = `${locale}/${before.slug}`;
    if (row.revision !== revision) {
      throw new SaveRefused("changed", `${address} was changed in the meantime. Read it again first.`);
    }

    const wanted = named(change);
    const post = fieldsOf({ ...before, ...wanted });
    const status = wanted.status ?? before.status;
    if (status === before.status && same(post, fieldsOf(before))) {
      throw new SaveRefused("invalid", `This changes nothing in ${address}.`);
    }
    if (post.slug !== before.slug && before.firstPublishedAt) {
      throw new SaveRefused("invalid", `${address} has been published, so its address can't change.`);
    }
    checkFields(post);
    await checkLinks(locale, post, id);

    const time = now().toISOString();
    const firstTime = status === "published" && !before.firstPublishedAt;
    const saysMore =
      revised &&
      (post.title !== before.title || post.description !== before.description || post.markdown !== before.markdown);
    const after: PostState = {
      ...post,
      locale,
      status,
      publishedAt: firstTime ? time : before.publishedAt,
      revisedAt: firstTime ? null : before.firstPublishedAt && saysMore ? time : before.revisedAt,
      firstPublishedAt: firstTime ? time : before.firstPublishedAt,
    };
    const shown = ({ tags }: PostFields) => tags.slice(0, TAGS_ON_IMAGE);
    const drawAgain =
      status === "published" &&
      !post.image &&
      (before.status === "draft" ||
        before.image !== null ||
        post.title !== before.title ||
        !same(shown(post), shown(before)));
    return { before, after, drawAgain };
  }

  return {
    createDrafts,
    planChange,
    render,

    /**
     * Changes a post, publishes it or takes it back to draft.
     *
     * `revised` says that the post now tells readers something else, and is not
     * just a corrected typo. Only then does the revised date move.
     *
     * `counterpart` is an existing post that gets the translation key of this one.
     * `alongside` is saved together with the change, or not at all.
     */
    async change(
      { id, revision }: PostRef,
      change: PostChange,
      { revised, counterpart, alongside = [] }: { revised: boolean; counterpart?: PostRef; alongside?: D1PreparedStatement[] },
    ): Promise<SavedPost> {
      const { before, after: post, drawAgain } = await planChange({ id, revision }, change, { revised });
      const { locale, status, publishedAt, revisedAt } = post;
      const address = `${locale}/${before.slug}`;
      const { html } = await render(post.markdown);

      await db
        .batch([
          copyStatement({ id, revision }),
          db
            .prepare(
              `UPDATE posts SET slug = ?2, title = ?3, description = ?4, content_md = ?5, content_html = ?6,
                 word_count = ?7, translation_key = ?8, is_featured = ?9, noindex = ?10, canonical_url = ?11,
                 image = ?12, status = ?13, published_at = ?14, revised_at = ?15, first_published_at = ?16,
                 revision = revision + 1, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?1`,
            )
            .bind(
              id, post.slug, post.title, post.description, post.markdown, html, countWords(post.markdown),
              post.translationKey, Number(post.featured), Number(post.noindex), post.canonical, post.image,
              status, publishedAt, revisedAt, post.firstPublishedAt,
            ),
          db.prepare("DELETE FROM post_tags WHERE post_id = ?1").bind(id),
          tagStatement(locale, post),
          oneCounterpartStatement(locale, post),
          ...linkStatements(counterpart, post.translationKey),
          ...alongside,
        ])
        .catch((error) => {
          throw refusal(error, {
            changed: counterpart ? `${address} or its counterpart` : address,
            taken: `${locale}/${post.slug}`,
          });
        });

      const shareImage = drawAgain ? await drawShareImage(locale, post) : "not needed";
      const visible = status === "published" || before.status === "published";
      return {
        id, revision: revision + 1, locale, slug: post.slug, status, publishedAt, revisedAt, shareImage,
        pageCache: visible ? await clear() : "not needed",
      };
    },

    /** Drops the cached pages after a change to something other than a post. */
    clearPages: clear,

    /**
     * Makes the HTML and the share image of a post again, and changes nothing else.
     *
     * A post that is saved at the same time gets both from that save, so this leaves it alone.
     */
    async refresh(id: number): Promise<{ address: string; outcome: "done" | "failed" } | undefined> {
      const row = await db
        .prepare(`SELECT p.revision, ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`)
        .bind(id)
        .first<{ revision: number; body: string }>();
      if (!row) return undefined;
      const post = JSON.parse(row.body) as PostState;
      const address = `${post.locale}/${post.slug}`;
      try {
        const updated = await db
          .prepare("UPDATE posts SET content_html = ?3 WHERE id = ?1 AND revision = ?2 RETURNING id")
          .bind(id, row.revision, (await render(post.markdown)).html)
          .first();
        const hasDrawnImage = post.status === "published" && !post.image;
        const outcome = updated && hasDrawnImage ? await drawShareImage(post.locale, post) : "done";
        return { address, outcome: outcome === "failed" ? "failed" : "done" };
      } catch (error) {
        console.error(error);
        return { address, outcome: "failed" };
      }
    },

    /** Draws the share images that show a renamed tag, and drops the cached pages. */
    async tagRenamed(tagId: number): Promise<{ shareImages: { drawn: string[]; failed: string[] }; pageCache: Outcome }> {
      const { results } = await db
        .prepare(
          `SELECT ${POST_JSON} AS body FROM posts p JOIN post_tags shown ON shown.post_id = p.id
            WHERE shown.tag_id = ?1 AND shown.position < ?2 AND p.status = 'published' AND p.image IS NULL`,
        )
        .bind(tagId, TAGS_ON_IMAGE)
        .all<{ body: string }>();
      const shareImages: { drawn: string[]; failed: string[] } = { drawn: [], failed: [] };
      for (const { body } of results) {
        const post = JSON.parse(body) as PostState;
        const outcome = await drawShareImage(post.locale, post);
        shareImages[outcome === "done" ? "drawn" : "failed"].push(`${post.locale}/${post.slug}`);
      }
      return { shareImages, pageCache: await clear() };
    },
  };
}

export type PostSaver = ReturnType<typeof createPostSaver>;
