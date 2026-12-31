/** Adds and renames tags. */
import { slugProblems } from "./content-checks.ts";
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

/** Readers see a new tag once a published post has it. */
export async function addTag(db: D1Database, { slug, tr, en }: NewTag): Promise<NewTag> {
  const tag = { slug, tr: tr.trim(), en: en.trim() };
  const problems = [...slugProblems(slug), ...checkNames(tag)];
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  const added = await db
    .prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES (?1, ?2, ?3) ON CONFLICT (slug) DO NOTHING RETURNING slug")
    .bind(tag.slug, tag.tr, tag.en)
    .first();
  if (!added) throw new SaveRefused("invalid", `There is already a tag ${slug}. See list_tags.`);
  return tag;
}

export interface TagState extends NewTag {
  id: number;
  revision: number;
}

export async function findTag(db: D1Database, slug: string): Promise<TagState> {
  const tag = await db
    .prepare("SELECT id, revision, slug, label_tr AS tr, label_en AS en FROM tags WHERE slug = ?1")
    .bind(slug)
    .first<TagState>();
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

/**
 * Renames a tag and keeps the previous copy, or stops when it was changed since `tag` was read.
 *
 * `alongside` is saved together with the change, or not at all. The share images
 * still have the old name afterwards: see `tagRenamed` in `save-post.ts`.
 */
export async function renameTag(db: D1Database, tag: TagState, alongside: D1PreparedStatement[] = []): Promise<void> {
  await db
    .batch([
      db
        .prepare(
          `INSERT INTO previous_copies (kind, subject, body)
           VALUES ('tag', ?3, (SELECT json_object('slug', slug, 'tr', label_tr, 'en', label_en)
                                 FROM tags WHERE id = ?1 AND revision = ?2))`,
        )
        .bind(tag.id, tag.revision, String(tag.id)),
      db
        .prepare("UPDATE tags SET label_tr = ?2, label_en = ?3, revision = revision + 1 WHERE id = ?1")
        .bind(tag.id, tag.tr, tag.en),
      ...alongside,
    ])
    .catch((error: unknown) => {
      if (error instanceof Error && error.message.includes("previous_copies.body")) {
        throw new SaveRefused("changed", `The tag ${tag.slug} was changed in the meantime. Propose it again.`);
      }
      throw error;
    });
}
