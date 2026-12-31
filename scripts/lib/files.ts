/** The way back from `content.ts`: turns what is in D1 into the files of `content/`. */

/** What `cf d1 raw` prints for one statement. */
export interface RawResult {
  success: boolean;
  results: { columns: string[]; rows: unknown[][] };
}

type Row = Record<string, unknown>;

/** One query per kind of file. `cf d1 raw` runs them one by one. */
export const QUERIES = {
  posts: `SELECT locale, slug, title, description, translation_key, status, is_featured, noindex, canonical_url,
                 image, published_at, revised_at, content_md,
                 (SELECT json_group_array(t.slug ORDER BY pt.position)
                    FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id) AS tags
            FROM posts p ORDER BY locale, slug`,
  tags: "SELECT slug, label_tr AS tr, label_en AS en FROM tags ORDER BY id",
  topics: "SELECT slug, match_all, match_any FROM topics ORDER BY position",
  topicTexts: `SELECT topic_slug, locale, title, description, intro FROM topic_texts`,
  pages: "SELECT locale, slug, body FROM pages ORDER BY locale, slug",
};

export type Tables = Record<keyof typeof QUERIES, Row[]>;

export const toRows = ({ results: { columns, rows } }: RawResult): Row[] =>
  rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));

const toJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Midnight is written as a plain date, the way it is typed by hand. */
const toDate = (iso: unknown) => String(iso).replace("T00:00:00.000Z", "");

/** Text goes through JSON, which is also valid YAML, so quotes and colons in it are safe. */
export function toPostFile(row: Row): string {
  const tags = JSON.parse(String(row.tags)) as string[];
  const lines = [
    `title: ${JSON.stringify(row.title)}`,
    `description: ${JSON.stringify(row.description)}`,
    row.published_at && `pubDate: ${toDate(row.published_at)}`,
    row.revised_at && `updatedDate: ${toDate(row.revised_at)}`,
    tags.length > 0 && `tags: [${tags.map((tag) => JSON.stringify(tag)).join(", ")}]`,
    row.translation_key && `translationKey: ${JSON.stringify(row.translation_key)}`,
    row.is_featured && "featured: true",
    row.status === "draft" && "draft: true",
    row.image && `image: ${JSON.stringify(row.image)}`,
    row.canonical_url && `canonical: ${JSON.stringify(row.canonical_url)}`,
    row.noindex && "noindex: true",
  ];
  return `---\n${lines.filter(Boolean).join("\n")}\n---\n\n${row.content_md}\n`;
}

/** File contents by their path inside `content/`. */
export function toFiles({ posts, tags, topics, topicTexts, pages }: Tables): Map<string, string> {
  const topicText = (slug: unknown, locale: string) => {
    const text = topicTexts.find((row) => row.topic_slug === slug && row.locale === locale);
    return { title: text?.title, descriptionMeta: text?.description, intro: text?.intro };
  };
  return new Map([
    ...posts.map((row): [string, string] => [`posts/${row.locale}/${row.slug}.md`, toPostFile(row)]),
    ...pages.map((row): [string, string] => [
      `pages/${row.locale}/${row.slug}.json`,
      toJson(JSON.parse(String(row.body))),
    ]),
    ["tags.json", toJson(tags)],
    [
      "topics.json",
      toJson(
        topics.map((row) => ({
          slug: row.slug,
          match: { all: JSON.parse(String(row.match_all)), any: JSON.parse(String(row.match_any)) },
          tr: topicText(row.slug, "tr"),
          en: topicText(row.slug, "en"),
        })),
      ),
    ],
  ]);
}
