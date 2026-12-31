/** Adds a tag. Readers see it once a published post has it. */
import { slugProblems } from "./content-checks.ts";
import { SaveRefused } from "./save-post.ts";

export interface NewTag {
  slug: string;
  tr: string;
  en: string;
}

export async function addTag(db: D1Database, { slug, tr, en }: NewTag): Promise<NewTag> {
  const tag = { slug, tr: tr.trim(), en: en.trim() };
  const problems = slugProblems(slug);
  if (tag.tr === "" || tag.en === "") problems.push("a tag needs a name in both languages");
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  const added = await db
    .prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES (?1, ?2, ?3) ON CONFLICT (slug) DO NOTHING RETURNING slug")
    .bind(tag.slug, tag.tr, tag.en)
    .first();
  if (!added) throw new SaveRefused("address taken", `There is already a tag ${slug}. See list_tags.`);
  return tag;
}
