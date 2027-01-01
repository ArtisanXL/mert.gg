/**
 * Changes that readers see. A proposal is stored with the revision it was made
 * from and changes nothing. Applying it is a second step, after the owner has
 * seen the difference.
 */
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import { type Locale, LOCALES } from "~/i18n";
import { FEATURED_ON_HOME } from "~/lib/posts";
import { missingPictures, picturesInPage } from "~/lib/picture-use";
import type { Pictures } from "~/lib/pictures";
import {
  POST_JSON, type PostChange, type PostRef, type PostSaver, type PostState, SaveRefused, type SavedPost, type Status,
} from "~/lib/save-post";
import { changeText, findNewPictures, findPage, type PageChange, type PageSlug, type PageState, type PageTexts, planPage, savePage } from "~/lib/save-page";
import { addSchedule, checkTime, readLocalTime, timeInWords } from "~/lib/schedules";
import { findTag, findTagById, planTag, renameTag, type TagState } from "~/lib/save-tag";
import {
  addTopic, findTopic, type NewTopic, ORDER_SUBJECT, planNewTopic, planOrder, planTopic, saveOrder, saveTopic,
  type TopicChange, type TopicFields, topicOrder, type TopicState,
} from "~/lib/save-topic";
import { getCounterpart, publishedIn } from "./content.ts";
import { type AppliedDeletion, createDeleting, type Deletion, type DeletionTarget, type TopicReturn } from "./deleting.ts";
import type { FetchElsewhere } from "./fetch-picture.ts";
import { addressOf, findPost, type PostAddress, toPostChange, type WantedChange } from "./post-changes.ts";
import { checkBeforePublishing } from "./publish-checks.ts";
import { type Counterpart, whatReadersGet } from "./what-readers-get.ts";

const LASTS_MINUTES = 60;

const SCHEDULE_NOTE =
  "It comes out within five minutes of that time. An earlier schedule is replaced. Any change to one of its drafts takes the whole schedule away.";

/** How long one call goes on refreshing. A request may use 30 seconds of CPU time, and one post takes far less than the rest. */
const REFRESH_SECONDS = 15;

type Stored =
  | { kind: "post"; post: PostRef; change: PostChange; revised: boolean; counterpart?: PostRef; isReturn?: boolean }
  /** The new content, with the revision it was made from. */
  | { kind: "tag"; tag: TagState }
  | { kind: "page"; page: PageState; newPictures: string[]; isReturn?: boolean }
  | { kind: "topic"; topic: TopicState }
  | { kind: "new topic"; topic: NewTopic }
  | { kind: "topic order"; before: string[]; after: string[] }
  | Deletion
  | TopicReturn
  | { kind: "schedule"; posts: PostRef[]; publishAt: string }
  /** The posts that are still to be done. */
  | { kind: "refresh"; posts: number[] };

type CopyKind = "post" | "page" | "topic" | "tag";

export type Applied =
  | { kind: "post"; post: SavedPost }
  | AppliedDeletion
  | ({ kind: "tag"; tag: string } & Awaited<ReturnType<PostSaver["tagRenamed"]>>)
  | { kind: "page"; page: PageSlug; pageCache: SavedPost["pageCache"]; missingPictures?: string[] }
  | { kind: "topic"; topic: string; pageCache: SavedPost["pageCache"] }
  | { kind: "schedule"; posts: string[]; publishes: string; unscheduled?: string }
  | { kind: "topic order"; order: string[]; pageCache: SavedPost["pageCache"] }
  | { kind: "refresh"; refreshed: number; failed: string[]; left: number; pageCache: SavedPost["pageCache"]; next?: string };

interface Copy {
  id: number;
  kind: CopyKind;
  subject: string;
  body: string;
  created_at: string;
}

type Plan = Awaited<ReturnType<PostSaver["planChange"]>>;

const PLAIN_FIELDS = ["status", "slug", "title", "description", "tags", "featured", "noindex", "canonical", "image"] as const;

/** What the preview of a draft shows, in the page or in its head. */
const PREVIEWED_FIELDS = ["title", "description", "markdown", "tags", "noindex", "canonical", "image"] as const;

/** What a return to a previous copy brings back. Not if the post is published, its address or its counterpart. */
const RETURNED_FIELDS = ["title", "description", "markdown", "tags", "featured", "noindex", "canonical", "image"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Names of the fields that differ. Those of one language are named as `tr.title`. */
const changedFields = (before: Record<string, unknown>, after: Record<string, unknown>): string[] =>
  Object.keys(before).flatMap((key) => {
    const [was, is] = [before[key], after[key]];
    if (isObject(was) && isObject(is)) return changedFields(was, is).map((inner) => `${key}.${inner}`);
    return same(was, is) ? [] : [key];
  });

const gone = (pictures: string[] = []) => (pictures.length > 0 ? { missingPictures: pictures } : {});

const textDifference = (before: string, after: string) =>
  createTwoFilesPatch("", "", `${before}\n`, `${after}\n`, "", "", { context: 2, headerOptions: OMIT_HEADERS });

const deletedSince = (kind: CopyKind) =>
  new SaveRefused(
    "missing",
    `The ${kind} of this copy is deleted. Bring it back first with bring_back: list_previous_copies with "deleted" names the copy for that.`,
  );

function fieldDifference(before: PostState, after: PostState): Record<string, unknown> {
  const difference: Record<string, unknown> = {};
  for (const field of PLAIN_FIELDS) {
    if (!same(before[field], after[field])) difference[field] = { from: before[field], to: after[field] };
  }
  if (before.markdown !== after.markdown) difference.markdown = textDifference(before.markdown, after.markdown);
  return difference;
}

export function createProposals(
  db: D1Database,
  loadSaver: () => Promise<PostSaver>,
  { pictures, fetchElsewhere }: { pictures: Pictures; fetchElsewhere: FetchElsewhere },
  now = () => new Date(),
) {
  const deleting = createDeleting(db, loadSaver, pictures);

  async function store(change: Stored): Promise<{ proposal: string; expires: string }> {
    const id = crypto.randomUUID();
    const time = now();
    await db
      .prepare("INSERT INTO proposals (id, change, created_at) VALUES (?1, ?2, ?3)")
      .bind(id, JSON.stringify(change), time.toISOString())
      .run();
    return { proposal: id, expires: new Date(time.valueOf() + LASTS_MINUTES * 60_000).toISOString() };
  }

  /** The post with a translation key, other than one post. */
  async function linkedTo(translationKey: string | null, id: number): Promise<Counterpart | null> {
    if (!translationKey) return null;
    return db
      .prepare("SELECT locale || '/' || slug AS address, status FROM posts WHERE translation_key = ?1 AND id <> ?2")
      .bind(translationKey, id)
      .first<Counterpart>();
  }

  /**
   * The address of the post that had a translation key when a previous copy of another post was kept. What a post was
   * at that time is in its next previous copy, or in the post itself when it didn't change since.
   * A deleted post always has one.
   */
  async function linkedAt(copy: number, translationKey: string | null, id: number): Promise<string | null> {
    if (!translationKey) return null;
    return db
      .prepare(
        `SELECT p.address
           FROM (SELECT CAST(id AS TEXT) AS subject, locale || '/' || slug AS address, translation_key FROM posts
                 UNION ALL SELECT subject, address, NULL FROM deleted_content WHERE kind = 'post') p
          WHERE p.subject <> ?1 AND ?2 = iif(
            EXISTS (SELECT 1 FROM previous_copies c WHERE c.kind = 'post' AND c.subject = p.subject AND c.id > ?3),
            (SELECT json_extract(c.body, '$.translationKey') FROM previous_copies c
              WHERE c.kind = 'post' AND c.subject = p.subject AND c.id > ?3 ORDER BY c.id LIMIT 1),
            p.translation_key)`,
      )
      .bind(String(id), translationKey, copy)
      .first<string>("address");
  }

  async function addressesOf(posts: PostRef[]): Promise<string[]> {
    const { results } = await db
      .prepare(
        `SELECT p.locale || '/' || p.slug AS address
           FROM json_each(?1) wanted JOIN posts p ON p.id = json_extract(wanted.value, '$.id') ORDER BY wanted.key`,
      )
      .bind(JSON.stringify(posts))
      .all<{ address: string }>();
    return results.map(({ address }) => address);
  }

  /** How a post differs from what readers saw before it was taken back to draft. */
  async function sinceLastPublished(id: number, after: PostState, counterpart: string | null) {
    const copy = await db
      .prepare(
        `SELECT id, body FROM previous_copies
          WHERE kind = 'post' AND subject = ?1 AND json_extract(body, '$.status') = 'published' ORDER BY id DESC LIMIT 1`,
      )
      .bind(String(id))
      .first<Pick<Copy, "id" | "body">>();
    if (!copy) return "There is no copy of what readers last saw.";
    const seen = JSON.parse(copy.body) as PostState;
    const from = await linkedAt(copy.id, seen.translationKey, id);
    return {
      ...fieldDifference(seen, after),
      ...(from === counterpart ? {} : { counterpart: { from, to: counterpart } }),
    };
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

  /** How a post changes, and what follows from it. `when` says when that is. */
  async function shownChange(id: number, { before, after, drawAgain }: Plan, linked: Counterpart | null, when: string) {
    const difference = fieldDifference(before, after);
    if (before.translationKey !== after.translationKey) {
      difference.counterpart = {
        from: (await linkedTo(before.translationKey, id))?.address ?? null,
        to: linked?.address ?? null,
      };
    }
    return {
      post: addressOf(before),
      difference,
      publishDate: before.publishedAt === after.publishedAt ? `stays ${after.publishedAt}` : `is set when ${when}`,
      revisedDate:
        after.revisedAt === null ? "none" : before.revisedAt === after.revisedAt ? `stays ${after.revisedAt}` : `moves to when ${when}`,
      shareImage: drawAgain ? "is drawn again" : "stays",
      ...(await homePage(id, before, after)),
    };
  }

  /** Everything that publishing a post would put out. */
  async function shownToReaders(id: number, { before, after, rendered }: Plan, linked: Counterpart | null) {
    return {
      readersGet: await whatReadersGet(db, after, rendered, linked),
      ...(before.firstPublishedAt ? { sinceLastPublished: await sinceLastPublished(id, after, linked?.address ?? null) } : {}),
    };
  }

  const check = (posts: { plan: Plan; linked: Counterpart | null }[]) =>
    checkBeforePublishing(
      db,
      posts.map(({ plan: { after, rendered }, linked }) => ({ post: after, html: rendered.html, counterpart: linked })),
      fetchElsewhere,
    );

  async function proposePost(proposed: Extract<Stored, { kind: "post" }>) {
    const { post, change, revised, counterpart, isReturn } = proposed;
    const plan = await (await loadSaver()).planChange(post, change, { revised, isReturn });
    const { before, after } = plan;
    const publishes = before.status === "draft" && after.status === "published";
    const unseen = PREVIEWED_FIELDS.filter((field) => !same(before[field], after[field]));
    if (publishes && unseen.length > 0) {
      throw new SaveRefused(
        "invalid",
        `The preview shows the draft as it is saved, so the owner would not see the new ${unseen.join(", ")}. Use edit_draft first, then propose to publish it.`,
      );
    }
    const linked = counterpart
      ? await db
          .prepare("SELECT locale || '/' || slug AS address, status FROM posts WHERE id = ?1")
          .bind(counterpart.id)
          .first<Counterpart>()
      : await linkedTo(after.translationKey, post.id);
    return {
      ...(await store(proposed)),
      ...(await shownChange(post.id, plan, linked, "this is applied")),
      ...gone(plan.missingPictures),
      ...(publishes ? { ...(await shownToReaders(post.id, plan, linked)), checks: await check([{ plan, linked }]) } : {}),
    };
  }

  /** The draft that is to be published at a time, as it would then be. `together` says that its counterpart is too. */
  async function planPublishing({ revision, ...address }: PostAddress & { revision: number }, at: Date, together: boolean) {
    const { id, status, translationKey } = await findPost(db, address);
    if (status === "published") throw new SaveRefused("invalid", `${addressOf(address)} is already published.`);
    const post = { id, revision };
    const plan = await (await loadSaver()).planChange(post, { status: "published" }, { revised: false, at });
    const linked = await linkedTo(translationKey, id);
    return { post, plan, linked: linked && together ? { ...linked, status: "published" as const } : linked };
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

  async function proposePage(before: PageState, texts: PageTexts, { isReturn }: { isReturn: boolean }) {
    const after = planPage(before, texts);
    const newPictures = isReturn ? [] : await findNewPictures(db, before, after);
    const lines = (text: unknown) => JSON.stringify(text, null, 2);
    const difference = Object.fromEntries(
      LOCALES.filter((locale) => !same(before.texts[locale], after.texts[locale]))
        .map((locale) => [locale, textDifference(lines(before.texts[locale]), lines(after.texts[locale]))]),
    );
    return {
      ...(await store({ kind: "page", page: after, newPictures, isReturn })),
      page: before.slug,
      difference,
      ...(isReturn ? gone(await missingPictures(db, picturesInPage(after))) : {}),
    };
  }

  async function proposeOrder(after: string[]) {
    const before = await topicOrder(db);
    planOrder(before, after);
    return { ...(await store({ kind: "topic order", before, after })), difference: { topicOrder: { from: before, to: after } } };
  }

  async function proposeTopic(before: TopicState, change: TopicChange) {
    const after = await planTopic(db, before, change);
    const [was, willBe] = await publishedIn(db, before, after);
    const difference: Record<string, unknown> = {};
    for (const field of ["matchAll", "matchAny"] as const) {
      if (!same(before[field], after[field])) difference[field] = { from: before[field], to: after[field] };
    }
    for (const locale of LOCALES) {
      for (const field of ["title", "description", "intro"] as const) {
        const [from, to] = [before[locale][field], after[locale][field]];
        if (from !== to) difference[`${locale}.${field}`] = { from, to };
      }
    }
    return {
      ...(await store({ kind: "topic", topic: after })),
      topic: before.slug,
      difference,
      publishedPosts: {
        count: willBe.length,
        comeIn: willBe.filter((address) => !was.includes(address)),
        dropOut: was.filter((address) => !willBe.includes(address)),
      },
    };
  }

  /** Does as many posts as fit in one request. What is left stays in the proposal, so that applying it again goes on from there. */
  async function refresh(id: string, posts: number[], saver: PostSaver): Promise<Applied> {
    const started = now().valueOf();
    const waiting = [...posts];
    const failedIds: number[] = [];
    const failed: string[] = [];
    let refreshed = 0;
    while (waiting.length > 0 && now().valueOf() - started < REFRESH_SECONDS * 1000) {
      const post = waiting.shift()!;
      const result = await saver.refresh(post);
      if (result?.outcome === "failed") {
        failedIds.push(post);
        failed.push(result.address);
      } else if (result) {
        refreshed++;
      }
      const left = [...waiting, ...failedIds];
      await db
        .prepare("UPDATE proposals SET change = ?2, applied_at = ?3 WHERE id = ?1")
        .bind(id, JSON.stringify({ kind: "refresh", posts: left } satisfies Stored), left.length === 0 ? now().toISOString() : null)
        .run();
    }
    const left = waiting.length + failedIds.length;
    return {
      kind: "refresh", refreshed, failed, left,
      pageCache: await saver.clearPages(),
      ...(left > 0 ? { next: "Apply the same proposal again to go on with the posts that are left." } : {}),
    };
  }

  async function copiesOf(kind: CopyKind, subject: string, current: string) {
    const { results } = await db
      .prepare("SELECT * FROM previous_copies WHERE kind = ?1 AND subject = ?2 ORDER BY id DESC")
      .bind(kind, subject)
      .all<Copy>();
    let next = JSON.parse(current) as Record<string, unknown>;
    return results.map((copy) => {
      const body = JSON.parse(copy.body) as Record<string, unknown>;
      const changed = changedFields(body, next);
      next = body;
      const { title, status, tr, en, order } = body;
      return {
        copy: copy.id,
        keptAt: `${copy.created_at.replace(" ", "T")}Z`,
        ...(kind === "post" ? { title, status } : kind === "tag" ? { tr, en } : { order }),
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
      const { change, counterpart } = await toPostChange(db, { ...post, ...address }, wanted, { approved: true });
      return proposePost({ kind: "post", post: { id: post.id, revision }, change: { ...change, status }, revised: !typo, counterpart });
    },

    tag: async (slug: string, names: { tr?: string; en?: string }) => proposeTag(await findTag(db, slug), names),

    async page(slug: PageSlug, changes: Partial<Record<Locale, PageChange[]>>) {
      const page = await findPage(db, slug);
      return proposePage(page, { tr: changeText(page.texts.tr, changes.tr ?? []), en: changeText(page.texts.en, changes.en ?? []) }, { isReturn: false });
    },

    topic: async (slug: string, change: TopicChange) => proposeTopic(await findTopic(db, slug), change),

    async newTopic(wanted: NewTopic) {
      const topic = await planNewTopic(db, wanted);
      const [posts] = await publishedIn(db, topic);
      return {
        ...(await store({ kind: "new topic", topic })),
        newTopic: topic,
        publishedPosts: posts,
        note: "It goes after the other topics. It can be changed or deleted later.",
      };
    },

    topicOrder: proposeOrder,

    /**
     * Publishes a draft later. `localTime` is a time in Istanbul, such as `2026-06-05T09:00`.
     * With `counterpartRevision` the counterpart comes out at the same moment.
     */
    async schedule(
      { counterpartRevision, ...draft }: PostAddress & { revision: number; counterpartRevision?: number },
      localTime: string,
    ) {
      const time = readLocalTime(localTime);
      checkTime(time, now());
      const together = counterpartRevision !== undefined;
      const publishing = [await planPublishing(draft, time, together)];
      if (together) {
        const counterpart = await getCounterpart(db, draft.locale, draft.slug);
        if (!counterpart) throw new SaveRefused("invalid", `${addressOf(draft)} has no counterpart. Leave out "counterpartRevision".`);
        publishing.push(await planPublishing({ ...counterpart, revision: counterpartRevision }, time, together));
      }
      const posts = [];
      for (const { post, plan, linked } of publishing) {
        posts.push({
          address: { locale: plan.after.locale, slug: plan.after.slug },
          revision: post.revision,
          ...(await shownChange(post.id, plan, linked, "it is published")),
          ...(await shownToReaders(post.id, plan, linked)),
        });
      }
      return {
        ...(await store({ kind: "schedule", posts: publishing.map(({ post }) => post), publishAt: time.toISOString() })),
        publishes: timeInWords(time),
        posts,
        checks: await check(publishing),
        note: SCHEDULE_NOTE,
      };
    },

    async deletion(target: DeletionTarget) {
      const { deletion, shown } = await deleting.plan(target);
      return { ...(await store(deletion)), ...shown };
    },

    /** A draft or tag comes back at once. A topic needs a proposal, because readers see it. */
    async bringBack(copy: number, newSlug?: string) {
      const answer = await deleting.bringBack(copy, newSlug);
      if (answer.kind !== "topic") return answer;
      return { kind: answer.kind, ...(await store(answer.change)), ...answer.shown };
    },

    /** Makes the HTML and share images of every post again, after a change to how the site makes them. */
    async refresh() {
      const { results } = await db
        .prepare("SELECT id, status = 'published' AND image IS NULL AS drawn FROM posts ORDER BY id")
        .all<{ id: number; drawn: number }>();
      if (results.length === 0) throw new SaveRefused("missing", "There are no posts.");
      return {
        ...(await store({ kind: "refresh", posts: results.map(({ id }) => id) })),
        posts: results.length,
        shareImages: results.filter(({ drawn }) => drawn).length,
        note: "Words, dates and previous copies stay. Drafts get no share image, and an own share image is not touched.",
      };
    },

    async returnTo(copyId: number, { typo }: { typo: boolean }) {
      const copy = await db.prepare("SELECT * FROM previous_copies WHERE id = ?1").bind(copyId).first<Copy>();
      if (copy?.kind === "tag") {
        const { tr, en } = JSON.parse(copy.body) as TagState;
        const tag = await findTagById(db, Number(copy.subject));
        if (!tag) throw deletedSince("tag");
        return proposeTag(tag, { tr, en });
      }
      if (copy?.kind === "page") return proposePage(await findPage(db, copy.subject as PageSlug), JSON.parse(copy.body) as PageTexts, { isReturn: true });
      if (copy?.kind === "topic" && copy.subject === ORDER_SUBJECT) {
        const { order } = JSON.parse(copy.body) as { order: string[] };
        const topics = await topicOrder(db);
        const added = topics.filter((slug) => !order.includes(slug));
        return proposeOrder([...order.filter((slug) => topics.includes(slug)), ...added]);
      }
      if (copy?.kind === "topic") {
        if (!(await topicOrder(db)).includes(copy.subject)) throw deletedSince("topic");
        return proposeTopic(await findTopic(db, copy.subject), JSON.parse(copy.body) as TopicFields);
      }
      if (!copy) throw new SaveRefused("missing", `There is no previous copy ${copyId}. See list_previous_copies.`);
      const id = Number(copy.subject);
      const revision = await db.prepare("SELECT revision FROM posts WHERE id = ?1").bind(id).first<number>("revision");
      if (revision === null) throw deletedSince("post");
      const body = JSON.parse(copy.body) as PostState;
      const change: PostChange = Object.fromEntries(RETURNED_FIELDS.map((field) => [field, body[field]]));
      return proposePost({ kind: "post", post: { id, revision }, change, revised: !typo, isReturn: true });
    },

    async copiesOfPost(address: PostAddress) {
      const { id } = await findPost(db, address);
      const current = await db.prepare(`SELECT ${POST_JSON} AS body FROM posts p WHERE p.id = ?1`).bind(id).first<string>("body");
      return copiesOf("post", String(id), current!);
    },

    async copiesOfTag(slug: string) {
      const tag = await findTag(db, slug);
      return copiesOf("tag", String(tag.id), JSON.stringify(tag));
    },

    copiesOfPage: async (slug: PageSlug) => copiesOf("page", slug, JSON.stringify((await findPage(db, slug)).texts)),

    copiesOfTopic: async (slug: string) => copiesOf("topic", slug, JSON.stringify(await findTopic(db, slug))),

    copiesOfOrder: async () => copiesOf("topic", ORDER_SUBJECT, JSON.stringify({ order: await topicOrder(db) })),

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
      if (change.kind === "refresh") return refresh(id, change.posts, saver);
      const alongside = [db.prepare("UPDATE proposals SET applied_at = ?2 WHERE id = ?1").bind(id, now().toISOString())];
      if (
        change.kind === "delete post" || change.kind === "delete tag" || change.kind === "delete topic" ||
        change.kind === "delete picture"
      ) {
        return deleting.apply(change, alongside);
      }
      if (change.kind === "bring back topic") {
        return { kind: "topic", topic: await deleting.applyTopicReturn(change, alongside), pageCache: await saver.clearPages() };
      }
      if (change.kind === "schedule") {
        checkTime(new Date(change.publishAt), now());
        const addresses = await addressesOf(change.posts);
        return { kind: "schedule", posts: addresses, publishes: timeInWords(change.publishAt), ...(await addSchedule(db, change, alongside)) };
      }
      if (change.kind === "tag") {
        await renameTag(db, change.tag, alongside);
        return { kind: "tag", tag: change.tag.slug, ...(await saver.tagRenamed(change.tag.id)) };
      }
      if (change.kind === "page") {
        const { page, newPictures, isReturn } = change;
        await savePage(db, page, { newPictures, alongside });
        return {
          kind: "page", page: page.slug, pageCache: await saver.clearPages(),
          ...(isReturn ? gone(await missingPictures(db, picturesInPage(page))) : {}),
        };
      }
      if (change.kind === "topic order") {
        await saveOrder(db, change, alongside);
        return { kind: "topic order", order: change.after, pageCache: await saver.clearPages() };
      }
      if (change.kind === "topic" || change.kind === "new topic") {
        if (change.kind === "topic") await saveTopic(db, change.topic, alongside);
        else await addTopic(db, change.topic, alongside);
        return { kind: "topic", topic: change.topic.slug, pageCache: await saver.clearPages() };
      }
      const { post, change: fields, revised, counterpart, isReturn } = change;
      return { kind: "post", post: await saver.change(post, fields, { revised, isReturn, counterpart, alongside }) };
    },
  };
}
