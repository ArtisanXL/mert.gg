/** Adds, changes, orders, deletes and brings back topics: their texts in both languages, and the tags that a post needs to be in them. */
import { type Locale, LOCALES } from "~/i18n";
import { slugProblems } from "./content-checks.ts";
import { type Deleted, listDeletedStatement, takeOffListStatements } from "./deleted-content.ts";
import { missingTagProblems, refuseMissingTags, tagsExistStatement } from "./known-tags.ts";
import { saveKeepingCopy } from "./previous-copy.ts";
import { SaveRefused } from "./save-post.ts";

const TEXTS = ["title", "description", "intro"] as const;

export type TopicText = Record<(typeof TEXTS)[number], string>;

export interface TopicFields {
  matchAll: string[];
  matchAny: string[];
  tr: TopicText;
  en: TopicText;
}

export interface TopicState extends TopicFields {
  slug: string;
  revision: number;
}

export type TopicChange = Partial<Pick<TopicFields, "matchAll" | "matchAny"> & Record<Locale, Partial<TopicText>>>;

const TOPIC_JSON = `SELECT json_object('matchAll', json(t.match_all), 'matchAny', json(t.match_any), ${LOCALES.map(
  (locale) => `'${locale}', json((SELECT json_object('title', title, 'description', description, 'intro', intro)
                 FROM topic_texts WHERE topic_slug = t.slug AND locale = '${locale}'))`,
).join(", ")}) FROM topics t`;

export async function findTopic(db: D1Database, slug: string): Promise<TopicState> {
  const row = await db
    .prepare(`SELECT revision, (${TOPIC_JSON} WHERE t.slug = ?1) AS body FROM topics WHERE slug = ?1`)
    .bind(slug)
    .first<{ revision: number; body: string }>();
  if (!row) throw new SaveRefused("missing", `There is no topic ${slug}. See list_topics.`);
  return { slug, revision: row.revision, ...(JSON.parse(row.body) as TopicFields) };
}

const tagsOf = ({ matchAll, matchAny }: Pick<TopicFields, "matchAll" | "matchAny">) => [...matchAll, ...matchAny];

async function checkTopic(db: D1Database, after: TopicFields): Promise<void> {
  const tags = tagsOf(after);
  const problems = [
    ...LOCALES.flatMap((locale) => TEXTS.filter((key) => after[locale][key] === "").map((key) => `${locale}.${key} is empty`)),
    ...(await missingTagProblems(db, tags)),
  ];
  if (tags.length === 0) problems.push("a topic needs at least one tag, or every post is in it");
  if (new Set(tags).size !== tags.length) problems.push("the same tag is there twice");
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
}

/** Checks a change to a topic and says what it would make of it. Writes nothing. */
export async function planTopic(db: D1Database, before: TopicState, change: TopicChange): Promise<TopicState> {
  const text = (locale: Locale) =>
    Object.fromEntries(TEXTS.map((key) => [key, (change[locale]?.[key] ?? before[locale][key]).trim()])) as TopicText;
  const after: TopicState = {
    ...before,
    matchAll: change.matchAll ?? before.matchAll,
    matchAny: change.matchAny ?? before.matchAny,
    tr: text("tr"),
    en: text("en"),
  };
  await checkTopic(db, after);
  if (JSON.stringify(after) === JSON.stringify(before)) {
    throw new SaveRefused("invalid", `This changes nothing in the topic ${before.slug}.`);
  }
  return after;
}

const copied = ({ slug, revision }: Pick<TopicState, "slug" | "revision">) =>
  ({ kind: "topic", subject: slug, body: `${TOPIC_JSON} WHERE t.slug = ? AND t.revision = ?`, params: [slug, revision] }) as const;

/** Saves a topic, or stops when it was changed since `topic` was read. `alongside` is saved with it, or not at all. */
export const saveTopic = (db: D1Database, topic: TopicState, alongside: D1PreparedStatement[] = []) =>
  saveKeepingCopy(
    db,
    copied(topic),
    [
      db
        .prepare("UPDATE topics SET match_all = ?2, match_any = ?3, revision = revision + 1 WHERE slug = ?1")
        .bind(topic.slug, JSON.stringify(topic.matchAll), JSON.stringify(topic.matchAny)),
      ...LOCALES.map((locale) =>
        db
          .prepare("UPDATE topic_texts SET title = ?3, description = ?4, intro = ?5 WHERE topic_slug = ?1 AND locale = ?2")
          .bind(topic.slug, locale, topic[locale].title, topic[locale].description, topic[locale].intro),
      ),
      tagsExistStatement(db, tagsOf(topic)),
      ...alongside,
    ],
  ).catch(async (error: unknown) => {
    await refuseMissingTags(db, tagsOf(topic));
    throw error;
  });

/**
 * Deletes a topic, and returns its last previous copy.
 *
 * Stops when it was changed since `topic` was read. `alongside` is saved with it, or not at all.
 */
export async function deleteTopic(
  db: D1Database,
  topic: Pick<TopicState, "slug" | "revision">,
  alongside: D1PreparedStatement[] = [],
): Promise<number> {
  const { slug, revision } = topic;
  const [listed] = await saveKeepingCopy(db, copied(topic), [
    listDeletedStatement(db, { kind: "topic", subject: slug, address: slug, revision, wasPublished: true }),
    db.prepare("DELETE FROM topic_texts WHERE topic_slug = ?1").bind(slug),
    db.prepare("DELETE FROM topics WHERE slug = ?1").bind(slug),
    ...alongside,
  ]);
  return (listed!.results as { copy: number }[])[0]!.copy;
}

export type NewTopic = TopicFields & { slug: string };

/** Refuses an address that a topic has, and names that topic. */
async function checkFree(db: D1Database, slug: string): Promise<void> {
  const { results } = await db
    .prepare("SELECT title FROM topic_texts WHERE topic_slug = ?1 ORDER BY locale DESC")
    .bind(slug)
    .all<{ title: string }>();
  if (results.length === 0) return;
  const titles = results.map(({ title }) => `“${title}”`).join(", ");
  throw new SaveRefused("address taken", `There is already a topic ${slug} (${titles}). See list_topics.`);
}

/** Checks a new topic and trims its texts. Writes nothing. */
export async function planNewTopic(db: D1Database, { slug, matchAll, matchAny, ...texts }: NewTopic): Promise<NewTopic> {
  const problems = slugProblems(slug);
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  await checkFree(db, slug);
  const text = ({ title, description, intro }: TopicText) => ({
    title: title.trim(), description: description.trim(), intro: intro.trim(),
  });
  const topic = { slug, matchAll, matchAny, tr: text(texts.tr), en: text(texts.en) };
  await checkTopic(db, topic);
  return topic;
}

/** Checks if a deleted topic can come back, and returns it as it would be. Writes nothing. */
export async function planTopicBack(db: D1Database, { address, body }: Deleted): Promise<NewTopic> {
  const topic: NewTopic = { slug: address, ...(JSON.parse(body) as TopicFields) };
  await checkFree(db, address);
  await checkTopic(db, topic);
  return topic;
}

/**
 * Adds a topic after the others. Its revision is higher than that of any deleted topic at its address,
 * so that no old proposal fits it. `alongside` is saved with it, or not at all.
 */
export async function addTopic(db: D1Database, topic: NewTopic, alongside: D1PreparedStatement[] = []): Promise<void> {
  await db
    .batch([
      db
        .prepare(
          `INSERT INTO topics (slug, position, match_all, match_any, revision)
           SELECT ?1, coalesce(max(position), -1) + 1, ?2, ?3,
                  (SELECT coalesce(max(revision), 0) + 1 FROM deleted_content WHERE kind = 'topic' AND address = ?1)
             FROM topics`,
        )
        .bind(topic.slug, JSON.stringify(topic.matchAll), JSON.stringify(topic.matchAny)),
      ...LOCALES.map((locale) =>
        db
          .prepare("INSERT INTO topic_texts (topic_slug, locale, title, description, intro) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(topic.slug, locale, topic[locale].title, topic[locale].description, topic[locale].intro),
      ),
      tagsExistStatement(db, tagsOf(topic)),
      ...alongside,
    ])
    .catch(async (error: unknown) => {
      await checkFree(db, topic.slug);
      await refuseMissingTags(db, tagsOf(topic));
      throw error;
    });
}

/** Restores a deleted topic after the others. `alongside` is saved with it, or not at all. */
export async function bringBackTopic(db: D1Database, deleted: Deleted, alongside: D1PreparedStatement[] = []): Promise<void> {
  await addTopic(db, await planTopicBack(db, deleted), [...takeOffListStatements(db, deleted), ...alongside]);
}

/** Where the previous copies of the order are kept. No topic can have this slug. */
export const ORDER_SUBJECT = "/order";

const ORDER = "SELECT json_group_array(slug ORDER BY position, slug) AS slugs FROM topics";

export const topicOrder = async (db: D1Database): Promise<string[]> =>
  JSON.parse((await db.prepare(ORDER).first<string>("slugs"))!) as string[];

/** Checks a new order: every topic, once. Writes nothing. */
export function planOrder(before: string[], after: string[]): void {
  if (JSON.stringify([...before].sort()) !== JSON.stringify([...after].sort())) {
    throw new SaveRefused("invalid", `Give every topic once: ${before.join(", ")}.`);
  }
  if (JSON.stringify(before) === JSON.stringify(after)) throw new SaveRefused("invalid", "The topics are already in this order.");
}

/** Saves the order, or stops when it is no longer `before`. `alongside` is saved with it, or not at all. */
export const saveOrder = (
  db: D1Database,
  { before, after }: { before: string[]; after: string[] },
  alongside: D1PreparedStatement[] = [],
) =>
  saveKeepingCopy(
    db,
    {
      kind: "topic",
      subject: ORDER_SUBJECT,
      name: "order",
      body: `SELECT json_object('order', json(slugs)) FROM (${ORDER}) WHERE slugs = ?`,
      params: [JSON.stringify(before)],
    },
    [
      db
        .prepare("UPDATE topics SET position = (SELECT key FROM json_each(?1) WHERE value = topics.slug)")
        .bind(JSON.stringify(after)),
      ...alongside,
    ],
  );
