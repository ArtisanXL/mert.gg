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
import {
  addressIsFreeStatement, type Deleted, deletedPostSeenAt, listDeletedPostStatement, takeOffListStatements,
} from "./deleted-content.ts";
import { refuseMissingTags, tagsExistStatement } from "./known-tags.ts";
import type { Render } from "./markdown.ts";
import {
  missingPictures, missingPicturesStatement, newIn, pictureProblem, picturesAreThereStatement, picturesInPost,
} from "./picture-use.ts";
import { type RemovedSchedule, removeSchedulesStatement, unscheduled } from "./schedules.ts";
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
  /** Pictures that the post names and that are gone. Only after a return or a bring back, which may name them. */
  missingPictures?: string[];
  /** Says that saving this took a schedule away, and from which posts. */
  unscheduled?: string;
}

export interface SavingTools {
  db: D1Database;
  images: Pick<R2Bucket, "put" | "delete">;
  render: Render;
  draw: (input: OgRenderInput) => Promise<Uint8Array<ArrayBuffer>>;
  /** Drops the cached pages. Throws when that fails. */
  clearPages: () => Promise<void>;
  now?: () => Date;
}

interface ChangeOptions {
  revised: boolean;
  isReturn?: boolean;
  counterpart?: PostRef;
  /** When the change is made. Now, unless it is given. */
  at?: Date;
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

export async function checkPictures(db: D1Database, addresses: string[]): Promise<void> {
  const problem = await pictureProblem(db, addresses);
  if (problem) throw new SaveRefused("invalid", problem);
}

/** A post as it is, or as it would be after a change. */
export interface PostState extends PostFields {
  locale: Locale;
  status: Status;
  publishedAt: string | null;
  revisedAt: string | null;
  firstPublishedAt: string | null;
  createdAt: string;
}

const flag = (column: string) => `json(iif(p.${column}, 'true', 'false'))`;

/** A post as one JSON document, for reading it and for its previous copies. */
export const POST_JSON = `json_object(
  'locale', p.locale, 'slug', p.slug, 'title', p.title, 'description', p.description, 'markdown', p.content_md,
  'tags', json((SELECT json_group_array(t.slug ORDER BY pt.position)
                  FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id)),
  'translationKey', p.translation_key, 'featured', ${flag("is_featured")}, 'noindex', ${flag("noindex")},
  'canonical', p.canonical_url, 'image', p.image, 'status', p.status,
  'publishedAt', p.published_at, 'revisedAt', p.revised_at, 'firstPublishedAt', p.first_published_at,
  'createdAt', p.created_at)`;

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

const showsDrawnImage = ({ status, image }: PostState) => status === "published" && !image;

const gone = (pictures: { address: string }[]): Pick<SavedPost, "missingPictures"> =>
  pictures.length > 0 ? { missingPictures: pictures.map(({ address }) => address) } : {};

/** Leaves out what the caller didn't name, so that it doesn't replace what is there. */
const named = <T extends object>(change: T) =>
  Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as T;

/** `changed` names what could have been changed by someone else, `taken` the new address. */
function refusal(error: unknown, { changed, taken }: { changed: string; taken?: string }): unknown {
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

  /** Gives a post those of its tags that are there, and returns them. */
  const tagStatement = (locale: Locale, { slug, tags }: PostFields) =>
    db
      .prepare(
        `INSERT INTO post_tags (post_id, tag_id, position)
         SELECT p.id, t.id, row_number() OVER (ORDER BY tag.key) - 1 FROM json_each(?3) tag JOIN tags t ON t.slug = tag.value
           JOIN posts p ON p.locale = ?1 AND p.slug = ?2
         RETURNING (SELECT slug FROM tags WHERE id = tag_id) AS slug`,
      )
      .bind(locale, slug, JSON.stringify(tags));

  /** What a post says now, or undefined when it is gone. */
  async function readPost(id: number): Promise<{ revision: number; post: PostState } | undefined> {
    const row = await db
      .prepare(`SELECT p.revision, ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`)
      .bind(id)
      .first<{ revision: number; body: string }>();
    return row ? { revision: row.revision, post: JSON.parse(row.body) as PostState } : undefined;
  }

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

  async function removeShareImage(locale: Locale, slug: string): Promise<Outcome> {
    try {
      await images.delete(shareImageKey(locale, slug));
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

  /** An address that readers saw stays with its post, also when that is deleted. */
  async function checkAddress(locale: Locale, slug: string): Promise<void> {
    const deleted = await deletedPostSeenAt(db, locale, slug);
    if (!deleted) return;
    const { title } = JSON.parse(deleted.body) as PostState;
    throw new SaveRefused(
      "address taken",
      `Readers once saw “${title}” at ${locale}/${slug}. It is deleted, and its address can't show another post. Bring it back with bring_back and copy ${deleted.copy}, or choose another address.`,
    );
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

  /** Adds the row of a draft. `kept` is what a deleted one had. */
  const insertStatement = (
    locale: Locale,
    post: PostFields,
    html: string,
    kept?: PostRef & Pick<PostState, "publishedAt" | "revisedAt" | "firstPublishedAt" | "createdAt">,
  ) =>
    db
      .prepare(
        `INSERT INTO posts (locale, slug, title, description, content_md, content_html, word_count,
                            translation_key, is_featured, noindex, canonical_url, image, status,
                            id, revision, published_at, revised_at, first_published_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'draft',
                 ?13, ?14, ?15, ?16, ?17, coalesce(?18, CURRENT_TIMESTAMP)) RETURNING id`,
      )
      .bind(
        locale, post.slug, post.title, post.description, post.markdown, html, countWords(post.markdown),
        post.translationKey, Number(post.featured), Number(post.noindex), post.canonical, post.image,
        kept?.id ?? null, kept?.revision ?? 1, kept?.publishedAt ?? null, kept?.revisedAt ?? null,
        kept?.firstPublishedAt ?? null, kept?.createdAt ?? null,
      );

  /** Takes the translation key from a post when its counterpart, deleted or not, doesn't have it or another post does. */
  const unlinkStatement = (locale: Locale, { id }: PostRef) =>
    db
      .prepare(
        `UPDATE posts SET translation_key = NULL
          WHERE id = ?1 AND translation_key IS NOT NULL
            AND (EXISTS (SELECT 1 FROM posts o WHERE o.translation_key = posts.translation_key AND o.locale = ?2 AND o.id <> ?1)
              OR NOT EXISTS (SELECT 1 FROM posts o WHERE o.translation_key = posts.translation_key AND o.locale <> ?2)
                 AND NOT EXISTS (SELECT 1 FROM deleted_content d JOIN previous_copies c ON c.id = d.copy
                                  WHERE d.kind = 'post' AND json_extract(c.body, '$.translationKey') = posts.translation_key
                                    AND json_extract(c.body, '$.locale') <> ?2))
          RETURNING id`,
      )
      .bind(id, locale);

  async function prepareDraft(locale: Locale, draft: NewDraft) {
    const post = fieldsOf({
      tags: [], translationKey: null, featured: false, noindex: false, canonical: null, image: null,
      ...named(draft),
    });
    checkFields(post);
    await checkLinks(locale, post, 0);
    await checkAddress(locale, post.slug);
    const { html } = await render(post.markdown);
    const pictures = picturesInPost({ ...post, locale, html });
    await checkPictures(db, pictures);
    return {
      locale,
      slug: post.slug,
      pictures,
      tags: post.tags,
      translationKey: post.translationKey,
      insert: insertStatement(locale, post, html),
      after: [
        tagStatement(locale, post),
        tagsExistStatement(db, post.tags),
        oneCounterpartStatement(locale, post),
        addressIsFreeStatement(db, locale, post.slug),
        picturesAreThereStatement(db, pictures),
      ],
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
    const [removed, ...results] = await db
      .batch<unknown>([
        removeSchedulesStatement(db, counterpart ? [counterpart.id] : []),
        ...prepared.map(({ insert }) => insert),
        ...prepared.flatMap(({ after }) => after),
        ...linkStatements(counterpart, prepared[0]?.translationKey ?? null),
      ])
      .catch(async (error) => {
        for (const { locale, slug, tags, pictures } of prepared) {
          await checkAddress(locale, slug);
          await refuseMissingTags(db, tags);
          await checkPictures(db, pictures);
        }
        throw refusal(error, { changed: "The counterpart", taken: await takenAddress(prepared) });
      });
    return prepared.map(({ locale, slug }, i) => ({
      id: (results[i]!.results[0] as { id: number }).id, revision: 1, locale, slug, status: "draft",
      publishedAt: null, revisedAt: null, shareImage: "not needed", pageCache: "not needed",
      ...(i === 0 ? unscheduled(removed!.results as RemovedSchedule[]) : {}),
    }));
  }

  /**
   * Checks a change and says what it would make of the post. Writes nothing.
   *
   * `isReturn` says that the post gets back what it said before. Only then may it newly name a picture that is gone.
   */
  async function planChange(
    { id, revision }: PostRef,
    change: PostChange,
    { revised, isReturn = false, at = now() }: Omit<ChangeOptions, "counterpart">,
  ) {
    const row = await db
      .prepare(`SELECT p.revision, p.content_html AS html, ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`)
      .bind(id)
      .first<{ revision: number; html: string; body: string }>();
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
    if (post.slug !== before.slug) await checkAddress(locale, post.slug);
    const rendered = await render(post.markdown);
    const pictures = picturesInPost({ ...post, locale, html: rendered.html });
    const newPictures = isReturn ? [] : newIn(pictures, picturesInPost({ ...before, html: row.html }));
    await checkPictures(db, newPictures);

    const time = at.toISOString();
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
      createdAt: before.createdAt,
    };
    const shown = ({ tags }: PostFields) => tags.slice(0, TAGS_ON_IMAGE);
    const drawAgain =
      status === "published" &&
      !post.image &&
      (before.status === "draft" ||
        before.image !== null ||
        post.title !== before.title ||
        !same(shown(post), shown(before)));
    return {
      before, after, drawAgain, rendered, pictures, newPictures,
      ...(isReturn ? { missingPictures: await missingPictures(db, pictures) } : {}),
    };
  }

  /**
   * Checks a change and prepares the statements that save it, for a batch of their own or together with others.
   *
   * The first statement returns the pictures that the post names and that are gone, the second the schedules that it removes.
   */
  async function prepareChange(ref: PostRef, change: PostChange, { revised, isReturn, counterpart, at }: ChangeOptions) {
    const { id } = ref;
    const plan = await planChange(ref, change, { revised, isReturn, at });
    const { before, after: post, rendered: { html }, pictures, newPictures } = plan;
    const { locale } = post;
    const address = `${locale}/${before.slug}`;
    return {
      plan,
      changed: counterpart ? `${address} or its counterpart` : address,
      taken: `${locale}/${post.slug}`,
      statements: [
        missingPicturesStatement(db, pictures),
        removeSchedulesStatement(db, counterpart ? [id, counterpart.id] : [id]),
        picturesAreThereStatement(db, newPictures),
        copyStatement(ref),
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
            post.status, post.publishedAt, post.revisedAt, post.firstPublishedAt,
          ),
        db.prepare("DELETE FROM post_tags WHERE post_id = ?1").bind(id),
        tagStatement(locale, post),
        tagsExistStatement(db, post.tags),
        oneCounterpartStatement(locale, post),
        addressIsFreeStatement(db, locale, post.slug),
        ...linkStatements(counterpart, post.translationKey),
      ],
      /** After the batch was stopped: says so when something that the post needs went away in the meantime. */
      async refuseWhatIsGone(): Promise<void> {
        if (post.slug !== before.slug) await checkAddress(locale, post.slug);
        await refuseMissingTags(db, post.tags);
        await checkPictures(db, newPictures);
      },
    };
  }

  return {
    createDrafts,
    planChange,

    /**
     * Changes a post, publishes it or takes it back to draft.
     *
     * `revised` says that the post now tells readers something else, and is not
     * just a corrected typo. Only then does the revised date move.
     *
     * `isReturn` says that the post gets back what it said before, so it may name pictures that are gone.
     * `counterpart` is an existing post that gets the translation key of this one.
     * `alongside` is saved together with the change, or not at all.
     */
    async change(
      ref: PostRef,
      change: PostChange,
      { alongside = [], ...how }: ChangeOptions & { alongside?: D1PreparedStatement[] },
    ): Promise<SavedPost> {
      const prepared = await prepareChange(ref, change, how);
      const { before, after: post, drawAgain } = prepared.plan;
      const { locale, status, publishedAt, revisedAt } = post;
      const [missing, removed] = await db
        .batch<unknown>([...prepared.statements, ...alongside])
        .catch(async (error) => {
          await prepared.refuseWhatIsGone();
          throw refusal(error, prepared);
        });

      const shareImage = drawAgain ? await drawShareImage(locale, post) : "not needed";
      const visible = status === "published" || before.status === "published";
      return {
        id: ref.id, revision: ref.revision + 1, locale, slug: post.slug, status, publishedAt, revisedAt, shareImage,
        pageCache: visible ? await clear() : "not needed",
        ...(how.isReturn ? gone(missing!.results as { address: string }[]) : {}),
        ...unscheduled(removed!.results as RemovedSchedule[]),
      };
    },

    /**
     * Publishes drafts at the same moment: all of them or none. `first` goes before that in the same batch.
     *
     * It draws no share images and leaves the cached pages, for `drawShareImage` and `clearPages`.
     */
    async publish(posts: PostRef[], first: D1PreparedStatement[]): Promise<void> {
      const at = now();
      const prepared = await Promise.all(
        posts.map((post) => prepareChange(post, { status: "published" }, { revised: false, at })),
      );
      await db.batch([...first, ...prepared.flatMap(({ statements }) => statements)]).catch(async (error) => {
        for (const { refuseWhatIsGone } of prepared) await refuseWhatIsGone();
        throw refusal(error, { changed: prepared.map(({ changed }) => changed).join(" or ") });
      });
    },

    /**
     * Draws the share image of a post as it is now. A post that readers can't see or with an own image needs none.
     * It has failed when the post was saved in the meantime, because the picture may then say something old.
     */
    async drawShareImage(id: number): Promise<Outcome> {
      try {
        const found = await readPost(id);
        if (!found || !showsDrawnImage(found.post)) return "not needed";
        const { revision, post } = found;
        const outcome = await drawShareImage(post.locale, post);
        const since = await readPost(id);
        if (!since) return await removeShareImage(post.locale, post.slug);
        return since.revision === revision ? outcome : "failed";
      } catch (error) {
        console.error(error);
        return "failed";
      }
    },

    /**
     * Deletes a draft, and keeps what it said in its last previous copy.
     *
     * Stops when it is not a draft at that revision any more. `alongside` is saved with it, or not at all.
     */
    async deleteDraft({ id, revision }: PostRef, alongside: D1PreparedStatement[] = []) {
      const results = await db
        .batch<unknown>([
          removeSchedulesStatement(db, [id]),
          db
            .prepare(
              `INSERT INTO previous_copies (kind, subject, body)
               VALUES ('post', ?3, (SELECT ${POST_JSON} FROM posts p WHERE p.id = ?1 AND p.revision = ?2 AND p.status = 'draft'))`,
            )
            .bind(id, revision, String(id)),
          listDeletedPostStatement(db, id),
          db.prepare("DELETE FROM post_tags WHERE post_id = ?1").bind(id),
          db
            .prepare(
              `DELETE FROM posts WHERE id = ?1
               RETURNING locale, slug, first_published_at IS NOT NULL AS wasPublished,
                         (SELECT copy FROM deleted_content WHERE kind = 'post' AND subject = ?2) AS copy`,
            )
            .bind(id, String(id)),
          ...alongside,
        ])
        .catch((error) => {
          throw refusal(error, { changed: "The draft" });
        });
      const { locale, slug, copy, wasPublished } = results[4]!.results[0] as
        { locale: Locale; slug: string; copy: number; wasPublished: number };
      return {
        address: `${locale}/${slug}`,
        copy,
        shareImage: await removeShareImage(locale, slug),
        pageCache: wasPublished ? await clear() : ("not needed" as const),
        ...unscheduled(results[0]!.results as RemovedSchedule[]),
      };
    },

    /**
     * Restores a deleted post as a draft, with its id and dates and a higher revision than it had.
     *
     * `unlinked` says that its counterpart is not linked to it any more, and `tagsLeftOut` names its tags that are gone.
     */
    async bringBack(deleted: Deleted, newSlug?: string): Promise<{ post: SavedPost; unlinked: boolean; tagsLeftOut: string[] }> {
      const post = JSON.parse(deleted.body) as PostState;
      const { locale } = post;
      const slug = newSlug ?? post.slug;
      if (slug !== post.slug) {
        if (deleted.wasPublished) {
          throw new SaveRefused("invalid", `${deleted.address} has been published, so its address can't change.`);
        }
        const problems = slugProblems(slug);
        if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
      }
      if (!deleted.wasPublished) await checkAddress(locale, slug);
      const ref: PostRef = { id: Number(deleted.subject), revision: deleted.revision + 1 };
      const { html } = await render(post.markdown);

      const results = await db
        .batch<{ slug?: string; address: string }>([
          ...takeOffListStatements(db, deleted),
          insertStatement(locale, { ...post, slug }, html, { ...post, ...ref }),
          tagStatement(locale, { ...post, slug }),
          unlinkStatement(locale, ref),
          addressIsFreeStatement(db, locale, slug),
          missingPicturesStatement(db, picturesInPost({ ...post, slug, html })),
        ])
        .catch(async (error) => {
          if (!deleted.wasPublished) await checkAddress(locale, slug);
          const other = await db
            .prepare("SELECT title FROM posts WHERE locale = ?1 AND slug = ?2 AND id <> ?3")
            .bind(locale, slug, ref.id)
            .first<string>("title");
          if (other !== null) {
            throw new SaveRefused("address taken", `“${other}” is at ${locale}/${slug} now. Give the draft another address with "newSlug".`);
          }
          throw refusal(error, { changed: deleted.address, taken: `${locale}/${slug}` });
        });
      return {
        post: {
          ...ref, locale, slug, status: "draft", publishedAt: post.publishedAt, revisedAt: post.revisedAt,
          shareImage: "not needed", pageCache: "not needed", ...gone(results.at(-1)!.results),
        },
        unlinked: results[4]!.results.length > 0,
        tagsLeftOut: post.tags.filter((tag) => !results[3]!.results.some(({ slug }) => slug === tag)),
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
      const found = await readPost(id);
      if (!found) return undefined;
      const { revision, post } = found;
      const address = `${post.locale}/${post.slug}`;
      try {
        const updated = await db
          .prepare("UPDATE posts SET content_html = ?3 WHERE id = ?1 AND revision = ?2 RETURNING id")
          .bind(id, revision, (await render(post.markdown)).html)
          .first();
        const hasDrawnImage = showsDrawnImage(post);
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
