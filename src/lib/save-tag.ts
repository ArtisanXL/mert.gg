import { SLUG } from "./content-checks.ts";
import { SaveRefused } from "./save-post.ts";

export interface NewTag {
  slug: string;
  /** Its name in Turkish. */
  tr: string;
  /** Its name in English. */
  en: string;
}

/** Adds a tag. Readers see it once a published post has it. */
export async function addTag(db: D1Database, { slug, tr, en }: NewTag): Promise<NewTag> {
  if (!SLUG.test(slug)) {
    throw new SaveRefused("invalid", '"slug" can only have a-z, 0-9 and single hyphens between them');
  }
  const tag = { slug, tr: tr.trim(), en: en.trim() };
  if (!tag.tr || !tag.en) throw new SaveRefused("invalid", "A tag needs a name in both languages");
  const added = await db
    .prepare(
      "INSERT INTO tags (slug, label_tr, label_en) VALUES (?1, ?2, ?3) ON CONFLICT (slug) DO NOTHING RETURNING slug",
    )
    .bind(tag.slug, tag.tr, tag.en)
    .first("slug");
  if (!added) throw new SaveRefused("address taken", `There is already a tag "${slug}".`);
  return tag;
}
