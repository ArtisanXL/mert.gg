/**
 * Draws the share image of every published post and puts it in R2.
 *
 *   pnpm og            posts without an image, into local storage
 *   pnpm og --remote   the same for the live site
 *   --force            all of them, for example after a title changed
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import config from "../cloudflare.config.ts";
import { shareImageKey } from "../src/lib/share-image.ts";
import { contentDir, readContent } from "./lib/content.ts";
import { renderOgPng } from "./lib/og-image.ts";

const { values: options } = parseArgs({
  options: { remote: { type: "boolean", default: false }, force: { type: "boolean", default: false } },
});

// These images show the name.
if (options.remote) await import("./require-author.ts");

const root = join(import.meta.dirname, "..");
const bucket = (config as { worker: { env: { SHARE_IMAGES: { name: string } } } }).worker.env.SHARE_IMAGES.name;

function objects(...args: string[]): string {
  const all = ["exec", "cf", "r2", "objects", ...args, "--bucket-name", bucket, ...(options.remote ? [] : ["--local"])];
  const { status, stdout } = spawnSync("pnpm", all, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1e8,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (status !== 0) throw new Error(`cf r2 objects ${args[0]} failed.`);
  return stdout;
}

/** The keys already in the bucket. */
function stored(): Set<string> {
  const size = 1000;
  const keys: string[] = [];
  for (;;) {
    const after = keys.at(-1);
    const page = JSON.parse(objects("list", "--per-page", `${size}`, ...(after ? ["--start-after", after] : []))) as {
      key: string;
    }[];
    keys.push(...page.map((object) => object.key));
    if (page.length < size) return new Set(keys);
  }
}

const { posts, tags } = await readContent(await contentDir(root, { sample: !options.remote }));
const labels = new Map(tags.map((tag) => [tag.slug, tag]));
const done = options.force ? new Set<string>() : stored();
const folder = await mkdtemp(join(tmpdir(), "og-"));

let drawn = 0;
try {
  for (const { status, locale, slug, title, image, tags: slugs } of posts) {
    const key = shareImageKey(locale, slug);
    if (status === "draft" || image || done.has(key)) continue;
    const file = join(folder, "og.png");
    const tagLabels = slugs.map((tag) => labels.get(tag)?.[locale] ?? tag);
    await writeFile(file, await renderOgPng({ title, tags: tagLabels, locale }));
    objects("put", key, "--file", file, "--content-type", "image/png");
    console.log(key);
    drawn++;
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
console.log(`${drawn} share images put in ${options.remote ? "the live bucket" : "local storage"}.`);
