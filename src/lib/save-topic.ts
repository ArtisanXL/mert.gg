/** Adds, changes and orders topics: their texts in both languages, and the tags that a post needs to be in them. */
import { type Locale, LOCALES } from "~/i18n";
import { slugProblems } from "./content-checks.ts";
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

async function checkTopic(db: D1Database, after: TopicFields): Promise<void> {
  const tags = [...after.matchAll, ...after.matchAny];
  const { results } = await db
    .prepare("SELECT slug FROM tags WHERE slug IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(tags))
    .all<{ slug: string }>();
  const problems = [
    ...LOCALES.flatMap((locale) => TEXTS.filter((key) => after[locale][key] === "").map((key) => `${locale}.${key} is empty`)),
    ...tags.filter((tag) => !results.some(({ slug }) => slug === tag)).map((tag) => `tag "${tag}" does not exist`),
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

/** Saves a topic, or stops when it was changed since `topic` was read. `alongside` is saved with it, or not at all. */
export const saveTopic = (db: D1Database, topic: TopicState, alongside: D1PreparedStatement[] = []) =>
  saveKeepingCopy(
    db,
    { kind: "topic", subject: topic.slug, body: `${TOPIC_JSON} WHERE t.slug = ? AND t.revision = ?`, params: [topic.slug, topic.revision] },
    [
      db
        .prepare("UPDATE topics SET match_all = ?2, match_any = ?3, revision = revision + 1 WHERE slug = ?1")
        .bind(topic.slug, JSON.stringify(topic.matchAll), JSON.stringify(topic.matchAny)),
      ...LOCALES.map((locale) =>
        db
          .prepare("UPDATE topic_texts SET title = ?3, description = ?4, intro = ?5 WHERE topic_slug = ?1 AND locale = ?2")
          .bind(topic.slug, locale, topic[locale].title, topic[locale].description, topic[locale].intro),
      ),
      ...alongside,
    ],
  );

export type NewTopic = TopicFields & { slug: string };

const taken = (slug: string) => new SaveRefused("address taken", `There is already a topic ${slug}. See list_topics.`);

/** Checks a new topic and trims its texts. Writes nothing. */
export async function planNewTopic(db: D1Database, { slug, matchAll, matchAny, ...texts }: NewTopic): Promise<NewTopic> {
  const problems = slugProblems(slug);
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  if (await db.prepare("SELECT 1 AS found FROM topics WHERE slug = ?1").bind(slug).first()) throw taken(slug);
  const text = ({ title, description, intro }: TopicText) => ({
    title: title.trim(), description: description.trim(), intro: intro.trim(),
  });
  const topic = { slug, matchAll, matchAny, tr: text(texts.tr), en: text(texts.en) };
  await checkTopic(db, topic);
  return topic;
}

/** Adds a topic after the others. `alongside` is saved with it, or not at all. */
export async function addTopic(db: D1Database, topic: NewTopic, alongside: D1PreparedStatement[] = []): Promise<void> {
  await db
    .batch([
      db
        .prepare(
          `INSERT INTO topics (slug, position, match_all, match_any)
           SELECT ?1, coalesce(max(position), -1) + 1, ?2, ?3 FROM topics`,
        )
        .bind(topic.slug, JSON.stringify(topic.matchAll), JSON.stringify(topic.matchAny)),
      ...LOCALES.map((locale) =>
        db
          .prepare("INSERT INTO topic_texts (topic_slug, locale, title, description, intro) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(topic.slug, locale, topic[locale].title, topic[locale].description, topic[locale].intro),
      ),
      ...alongside,
    ])
    .catch((error: unknown) => {
      if (error instanceof Error && error.message.includes("topics.slug")) throw taken(topic.slug);
      throw error;
    });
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
