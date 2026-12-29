/**
 * Draws the share image of every published post into `public/`.
 *
 *   pnpm og           only posts without an image
 *   pnpm og --force   all of them, for example after a title changed
 */
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { contentDir, readContent } from "./lib/content.ts";
import { renderOgPng } from "./lib/og-image.ts";

const { values: options } = parseArgs({ options: { force: { type: "boolean", default: false } } });

const root = join(import.meta.dirname, "..");
const { posts, tags } = await readContent(await contentDir(root, { sample: false }));
const labels = new Map(tags.map((tag) => [tag.slug, tag]));

let drawn = 0;
for (const { status, locale, slug, title, tags: slugs } of posts) {
  const file = join(root, `public/${locale}/blog/${slug}/og.png`);
  const exists = await access(file).then(() => true, () => false);
  if (status === "draft" || (exists && !options.force)) continue;
  await mkdir(dirname(file), { recursive: true });
  const tagLabels = slugs.map((tag) => labels.get(tag)?.[locale] ?? tag);
  await writeFile(file, await renderOgPng({ title, tags: tagLabels, locale }));
  drawn++;
}
console.log(`${drawn} share images drawn.`);
