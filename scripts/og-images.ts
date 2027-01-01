/**
 * Draws the share images of published posts into local storage. On the live
 * site the Worker draws them.
 *
 *   pnpm og    posts without an image
 *   --force    all of them, for example after a title changed
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { shareImageKey } from "../src/lib/share-image.ts";
import { putLocalObject, storedKeys } from "./lib/bucket.ts";
import { contentDir, readContent } from "./lib/content.ts";
import { renderOgPng } from "./lib/og-image.ts";

const { values: options } = parseArgs({
  options: { force: { type: "boolean", default: false } },
});

const root = join(import.meta.dirname, "..");
const { posts, tags } = await readContent(await contentDir(root));
const labels = new Map(tags.map((tag) => [tag.slug, tag]));
const done = options.force ? new Set<string>() : storedKeys();
const folder = await mkdtemp(join(tmpdir(), "og-"));

let drawn = 0;
try {
  for (const { status, locale, slug, title, image, tags: slugs } of posts) {
    const key = shareImageKey(locale, slug);
    if (status === "draft" || image || done.has(key)) continue;
    const file = join(folder, "og.png");
    const tagLabels = slugs.map((tag) => labels.get(tag)?.[locale] ?? tag);
    await writeFile(file, await renderOgPng({ title, tags: tagLabels, locale }));
    putLocalObject(key, file, "image/png");
    console.log(key);
    drawn++;
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
console.log(`${drawn} share images put in local storage.`);
