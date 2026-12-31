/**
 * Changes that readers see. A proposal is stored with the revision it was made
 * from and changes nothing. Applying it is a second step, after the owner has
 * seen the difference.
 */
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import { FEATURED_ON_HOME } from "~/lib/posts";
import {
  POST_JSON, type PostChange, type PostRef, type PostSaver, type PostState, SaveRefused, type SavedPost, type Status,
} from "~/lib/save-post";
import { findTag, planTag, renameTag, type TagState } from "~/lib/save-tag";
import { addressOf, findPost, type PostAddress, toPostChange, type WantedChange } from "./post-changes.ts";

const LASTS_MINUTES = 60;

type Stored =
  | { kind: "post"; post: PostRef; change: PostChange; revised: boolean; counterpart?: PostRef }
  /** The new names, with the revision they were made from. */
  | { kind: "tag"; tag: TagState };

export type Applied =
  | { kind: "post"; post: SavedPost }
  | ({ kind: "tag"; tag: string } & Awaited<ReturnType<PostSaver["tagRenamed"]>>);

interface Copy {
  id: number;
  kind: string;
  subject: string;
  body: string;
  created_at: string;
}

const PLAIN_FIELDS = ["status", "slug", "title", "description", "tags", "featured", "noindex", "canonical", "image"] as const;

/** What a return to a previous copy brings back. Not if the post is published, its address or its counterpart. */
const RETURNED_FIELDS = ["title", "description", "markdown", "tags", "featured", "noindex", "canonical", "image"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const textDifference = (before: string, after: string) =>
  createTwoFilesPatch("", "", `${before}\n`, `${after}\n`, "", "", { context: 2, headerOptions: OMIT_HEADERS });

export function createProposals(db: D1Database, loadSaver: () => Promise<PostSaver>, now = () => new Date()) {
  async function store(change: Stored): Promise<{ proposal: string; expires: string }> {
    const id = crypto.randomUUID();
    const time = now();
    await db
      .prepare("INSERT INTO proposals (id, change, created_at) VALUES (?1, ?2, ?3)")
      .bind(id, JSON.stringify(change), time.toISOString())
      .run();
    return { proposal: id, expires: new Date(time.valueOf() + LASTS_MINUTES * 60_000).toISOString() };
  }

  /** Addresses of the posts with a translation key, other than one post. */
  async function linkedTo(translationKey: string | null, id: number): Promise<string | null> {
    if (!translationKey) return null;
    return db
      .prepare("SELECT locale || '/' || slug AS address FROM posts WHERE translation_key = ?1 AND id <> ?2")
      .bind(translationKey, id)
      .first<string>("address");
  }

  async function homePage(id: number, before: PostState, after: PostState) {
    const { results: others } = await db
      .prepare(
        `SELECT slug, published_at AS publishedAt FROM posts
          WHERE locale = ?1 AND id <> ?2 AND status = 'published' AND is_featured = 1
          ORDER BY published_at DESC, slug LIMIT ?3`,
      )
      .bind(before.locale, id, FEATURED_ON_HOME)
      .all<{ slug: string; publishedAt: string }>();
    const featured = (post: PostState) =>
      [...others, ...(post.status === "published" && post.featured ? [{ slug: post.slug, publishedAt: post.publishedAt! }] : [])]
        .sort((a, b) => (a.publishedAt === b.publishedAt ? (a.slug < b.slug ? -1 : 1) : a.publishedAt < b.publishedAt ? 1 : -1))
        .slice(0, FEATURED_ON_HOME)
        .map(({ slug }) => addressOf({ locale: before.locale, slug }));
    const [was, willBe] = [featured(before), featured(after)];
    const comesOn = willBe.filter((address) => !was.includes(address));
    const dropsOff = was.filter((address) => !willBe.includes(address));
    return comesOn.length + dropsOff.length > 0 ? { featuredOnHomePage: { comesOn, dropsOff } } : {};
  }

  async function proposePost(proposed: Extract<Stored, { kind: "post" }>) {
    const { post, change, revised, counterpart } = proposed;
    const { before, after, drawAgain } = await (await loadSaver()).planChange(post, change, { revised });
    const difference: Record<string, unknown> = {};
    for (const field of PLAIN_FIELDS) {
      if (!same(before[field], after[field])) difference[field] = { from: before[field], to: after[field] };
    }
    if (before.translationKey !== after.translationKey) {
      const to = counterpart
        ? await db.prepare("SELECT locale || '/' || slug AS address FROM posts WHERE id = ?1").bind(counterpart.id).first<string>("address")
        : await linkedTo(after.translationKey, post.id);
      difference.counterpart = { from: await linkedTo(before.translationKey, post.id), to };
    }
    if (before.markdown !== after.markdown) difference.markdown = textDifference(before.markdown, after.markdown);
    return {
      ...(await store(proposed)),
      post: addressOf(before),
      difference,
      publishDate: before.publishedAt === after.publishedAt ? `stays ${after.publishedAt}` : "is set when this is applied",
      revisedDate:
        after.revisedAt === null ? "none" : before.revisedAt === after.revisedAt ? `stays ${after.revisedAt}` : "moves to when this is applied",
      shareImage: drawAgain ? "is drawn again" : "stays",
      ...(await homePage(post.id, before, after)),
    };
  }

  async function proposeTag(before: TagState, names: { tr?: string; en?: string }) {
    const after = planTag(before, names);
    const { results } = await db
      .prepare(
        `SELECT p.locale || '/' || p.slug AS address FROM posts p JOIN post_tags pt ON pt.post_id = p.id
          WHERE pt.tag_id = ?1 AND p.status = 'published' ORDER BY address`,
      )
      .bind(before.id)
      .all<{ address: string }>();
    const difference = Object.fromEntries(
      (["tr", "en"] as const).filter((locale) => before[locale] !== after[locale])
        .map((locale) => [locale, { from: before[locale], to: after[locale] }]),
    );
    return {
      ...(await store({ kind: "tag", tag: after })),
      tag: before.slug,
      difference,
      publishedPostsWithIt: results.map(({ address }) => address),
    };
  }

  async function copiesOf(kind: "post" | "tag", id: number, current: string) {
    const { results } = await db
      .prepare("SELECT * FROM previous_copies WHERE kind = ?1 AND subject = ?2 ORDER BY id DESC")
      .bind(kind, String(id))
      .all<Copy>();
    let next = JSON.parse(current) as Record<string, unknown>;
    return results.map((copy) => {
      const body = JSON.parse(copy.body) as Record<string, unknown>;
      const changed = Object.keys(body).filter((key) => !same(body[key], next[key]));
      next = body;
      const { title, status, tr, en } = body;
      return {
        copy: copy.id,
        keptAt: `${copy.created_at.replace(" ", "T")}Z`,
        ...(kind === "post" ? { title, status } : { tr, en }),
        thenChanged: changed,
      };
    });
  }

  return {
    /** Publishes, takes back to draft or edits. A draft that stays a draft needs no proposal. */
    async post(
      { revision, ...address }: PostAddress & { revision: number },
      { status, ...wanted }: WantedChange & { status?: Status },
      { typo }: { typo: boolean },
    ) {
      const post = await findPost(db, address);
      if (post.status === "draft" && status !== "published") {
        throw new SaveRefused("invalid", `${addressOf(address)} is a draft. Use edit_draft, or publish it with "status".`);
      }
      const { change, counterpart } = await toPostChange(db, { ...address, markdown: post.markdown }, wanted, { approved: true });
      return proposePost({ kind: "post", post: { id: post.id, revision }, change: { ...change, status }, revised: !typo, counterpart });
    },

    tag: async (slug: string, names: { tr?: string; en?: string }) => proposeTag(await findTag(db, slug), names),

    async returnTo(copyId: number, { typo }: { typo: boolean }) {
      const copy = await db.prepare("SELECT * FROM previous_copies WHERE id = ?1").bind(copyId).first<Copy>();
      if (copy?.kind === "tag") {
        const { slug, tr, en } = JSON.parse(copy.body) as TagState;
        return proposeTag(await findTag(db, slug), { tr, en });
      }
      if (copy?.kind !== "post") {
        throw new SaveRefused("missing", `There is no previous copy ${copyId} of a post or tag. See list_previous_copies.`);
      }
      const id = Number(copy.subject);
      const revision = await db.prepare("SELECT revision FROM posts WHERE id = ?1").bind(id).first<number>("revision");
      if (revision === null) throw new SaveRefused("missing", "The post of this copy is not there any more.");
      const body = JSON.parse(copy.body) as PostState;
      const change: PostChange = Object.fromEntries(RETURNED_FIELDS.map((field) => [field, body[field]]));
      return proposePost({ kind: "post", post: { id, revision }, change, revised: !typo });
    },

    async copiesOfPost(address: PostAddress) {
      const { id } = await findPost(db, address);
      const current = await db.prepare(`SELECT ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`).bind(id).first<string>("body");
      return copiesOf("post", id, current!);
    },

    async copiesOfTag(slug: string) {
      const tag = await findTag(db, slug);
      return copiesOf("tag", tag.id, JSON.stringify(tag));
    },

    async apply(id: string): Promise<Applied> {
      const row = await db
        .prepare("SELECT change, created_at, applied_at FROM proposals WHERE id = ?1")
        .bind(id)
        .first<{ change: string; created_at: string; applied_at: string | null }>();
      if (!row) throw new SaveRefused("missing", "There is no such proposal.");
      if (row.applied_at) throw new SaveRefused("invalid", "This proposal was already applied.");
      if (now().valueOf() - new Date(row.created_at).valueOf() >= LASTS_MINUTES * 60_000) {
        throw new SaveRefused("invalid", "This proposal is more than an hour old. Propose it again and show the new difference.");
      }
      const change = JSON.parse(row.change) as Stored;
      const saver = await loadSaver();
      const alongside = [db.prepare("UPDATE proposals SET applied_at = ?2 WHERE id = ?1").bind(id, now().toISOString())];
      if (change.kind === "tag") {
        await renameTag(db, change.tag, alongside);
        return { kind: "tag", tag: change.tag.slug, ...(await saver.tagRenamed(change.tag.id)) };
      }
      const { post, change: fields, revised, counterpart } = change;
      return { kind: "post", post: await saver.change(post, fields, { revised, counterpart, alongside }) };
    },
  };
}
