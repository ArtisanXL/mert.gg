/** Changes topics: their texts in both languages, and the tags that a post needs to be in them. */
import { type Locale, LOCALES } from "~/i18n";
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
