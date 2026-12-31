/** Adds, renames, deletes and brings back tags. */
import { slugProblems } from "./content-checks.ts";
import { type Deleted, listDeletedStatement, takeOffListStatements } from "./deleted-content.ts";
import { saveKeepingCopy } from "./previous-copy.ts";
import { SaveRefused } from "./save-post.ts";

export interface NewTag {
  slug: string;
  tr: string;
  en: string;
}

/** Mistakes in the names, which readers see. */
function checkNames({ tr, en }: { tr: string; en: string }): string[] {
  return tr === "" || en === "" ? ["a tag needs a name in both languages"] : [];
}

const taken = ({ slug, tr, en }: NewTag) =>
  new SaveRefused("address taken", `There is already a tag ${slug} (“${tr}”, “${en}”). See list_tags.`);

/** Readers see a new tag once a published post has it. */
export async function addTag(db: D1Database, { slug, tr, en }: NewTag): Promise<NewTag> {
  const tag = { slug, tr: tr.trim(), en: en.trim() };
  const problems = [...slugProblems(slug), ...checkNames(tag)];
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  const added = await db
    .prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES (?1, ?2, ?3) ON CONFLICT (slug) DO NOTHING RETURNING slug")
    .bind(tag.slug, tag.tr, tag.en)
    .first();
  if (!added) throw taken(await findTag(db, slug));
  return tag;
}

export interface TagState extends NewTag {
  id: number;
  revision: number;
}

const TAG = "SELECT id, revision, slug, label_tr AS tr, label_en AS en FROM tags";

export const findTagById = (db: D1Database, id: number) => db.prepare(`${TAG} WHERE id = ?1`).bind(id).first<TagState>();

export async function findTag(db: D1Database, slug: string): Promise<TagState> {
  const tag = await db.prepare(`${TAG} WHERE slug = ?1`).bind(slug).first<TagState>();
  if (!tag) throw new SaveRefused("missing", `There is no tag ${slug}. See list_tags.`);
  return tag;
}

/** Checks new names for a tag and says what they would make of it. Writes nothing. */
export function planTag(before: TagState, names: { tr?: string; en?: string }): TagState {
  const after = { ...before, tr: (names.tr ?? before.tr).trim(), en: (names.en ?? before.en).trim() };
  const problems = checkNames(after);
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  if (after.tr === before.tr && after.en === before.en) {
    throw new SaveRefused("invalid", `This changes nothing in the tag ${before.slug}.`);
  }
  return after;
}

const TAG_JSON = "SELECT json_object('slug', slug, 'tr', label_tr, 'en', label_en) FROM tags WHERE id = ? AND revision = ?";

/** Names what uses the tag of the query around it. */
const USES = `SELECT p.locale || '/' || p.slug || iif(p.status = 'draft', ' (draft)', '') AS name, 1 AS place
    FROM post_tags pt JOIN posts p ON p.id = pt.post_id WHERE pt.tag_id = tags.id
  UNION ALL SELECT 'the topic ' || t.slug, 2 FROM topics t
   WHERE tags.slug IN (SELECT value FROM json_each(t.match_all) UNION SELECT value FROM json_each(t.match_any))`;

/** Refuses to go on when a post, a draft or a topic uses the tag, and names them. */
export async function checkUnused(db: D1Database, { id, slug }: TagState): Promise<void> {
  const uses = await db
    .prepare(`SELECT (SELECT json_group_array(name ORDER BY place, name) FROM (${USES})) AS uses FROM tags WHERE id = ?1`)
    .bind(id)
    .first<string>("uses");
  const names = JSON.parse(uses ?? "[]") as string[];
  if (names.length > 0) throw new SaveRefused("invalid", `The tag ${slug} can't be deleted while something uses it: ${names.join(", ")}.`);
}

/**
 * Deletes a tag that nothing uses, and returns its last previous copy.
 *
 * Stops when it was changed since `tag` was read, or when something uses it by now.
 * `alongside` is saved with it, or not at all.
 */
export async function deleteTag(db: D1Database, tag: TagState, alongside: D1PreparedStatement[] = []): Promise<number> {
  const subject = String(tag.id);
  const [listed] = await saveKeepingCopy(
    db,
    { kind: "tag", subject, name: tag.slug, body: `${TAG_JSON} AND NOT EXISTS (${USES})`, params: [tag.id, tag.revision] },
    [
      listDeletedStatement(db, { kind: "tag", subject, address: tag.slug, revision: tag.revision, wasPublished: false }),
      db.prepare("DELETE FROM tags WHERE id = ?1").bind(tag.id),
      ...alongside,
    ],
  ).catch(async (error: unknown) => {
    await checkUnused(db, tag);
    throw error;
  });
  return (listed!.results as { copy: number }[])[0]!.copy;
}

/** Restores a deleted tag with its id and a higher revision than it had. */
export async function bringBackTag(db: D1Database, deleted: Deleted): Promise<NewTag> {
  const { slug, tr, en } = JSON.parse(deleted.body) as NewTag;
  await db
    .batch([
      ...takeOffListStatements(db, deleted),
      db
        .prepare("INSERT INTO tags (id, slug, label_tr, label_en, revision) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(Number(deleted.subject), slug, tr, en, deleted.revision + 1),
    ])
    .catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("tags.slug")) throw taken(await findTag(db, slug));
      if (message.includes("previous_copies.body")) throw new SaveRefused("changed", `The tag ${slug} was already brought back.`);
      throw error;
    });
  return { slug, tr, en };
}

/**
 * Renames a tag and keeps the previous copy, or stops when it was changed since `tag` was read.
 *
 * `alongside` is saved together with the change, or not at all. The share images
 * still have the old name afterwards: see `tagRenamed` in `save-post.ts`.
 */
export async function renameTag(db: D1Database, tag: TagState, alongside: D1PreparedStatement[] = []): Promise<void> {
  await saveKeepingCopy(
    db,
    {
      kind: "tag",
      subject: String(tag.id),
      name: tag.slug,
      body: TAG_JSON,
      params: [tag.id, tag.revision],
    },
    [
      db
        .prepare("UPDATE tags SET label_tr = ?2, label_en = ?3, revision = revision + 1 WHERE id = ?1")
        .bind(tag.id, tag.tr, tag.en),
      ...alongside,
    ],
  );
}
