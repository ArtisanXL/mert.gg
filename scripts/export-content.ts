/**
 * Writes what is in D1 to `content/`: a backup of the live site, or content for a local one.
 *
 *   pnpm content:export --remote   from the live database
 *   pnpm content:export            from the local database
 *   --force     replace what an earlier export left in `content/`
 */
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import config from "../cloudflare.config.ts";
import { getObject, storedKeys } from "./lib/bucket.ts";
import { isThere } from "./lib/content.ts";
import { QUERIES, type RawResult, toFiles, toRows, type Tables } from "./lib/files.ts";

const { values: options } = parseArgs({
  options: { remote: { type: "boolean", default: false }, force: { type: "boolean", default: false } },
});

const root = join(import.meta.dirname, "..");
const content = join(root, "content");
if (!options.force && (await isThere(content))) {
  console.error("content/ is already here. Move it away to keep it, or add --force to replace it.");
  process.exit(1);
}

const databaseId = (config as { worker: { env: { DB: { id: string } } } }).worker.env.DB.id;
function query(sql: string) {
  const args = ["exec", "cf", "d1", "raw", databaseId, "--sql", sql.replace(/\s+/g, " ")];
  if (!options.remote) args.push("--local");
  const { status, stdout } = spawnSync("pnpm", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1e8,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [result] = status === 0 ? (JSON.parse(stdout) as RawResult[]) : [];
  if (!result?.success) throw new Error("D1 did not answer, nothing was written.");
  return toRows(result);
}

const tables = Object.fromEntries(Object.entries(QUERIES).map(([name, sql]) => [name, query(sql)])) as Tables;
if (tables.posts.length === 0) throw new Error("There are no posts in this database, nothing was written.");

const keyOf = (picture: { address?: unknown }) => String(picture.address).slice(1);
const stored = tables.pictures.length > 0 ? storedKeys({ prefix: "pictures/", remote: options.remote }) : new Set<string>();
const pictures: Tables["pictures"] = [];
const lost: Tables["pictures"] = [];
for (const picture of tables.pictures) {
  const key = keyOf(picture);
  const isKept = stored.has(key) || (await isThere(join(content, key)));
  (isKept ? pictures : lost).push(picture);
}

const folder = await mkdtemp(join(tmpdir(), "content-"));
try {
  for (const [path, text] of toFiles({ ...tables, pictures })) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  if (pictures.length > 0) await mkdir(join(folder, "pictures"));
  for (const key of pictures.map(keyOf)) {
    await writeFile(join(folder, key), stored.has(key) ? getObject(key, options) : await readFile(join(content, key)));
  }

  // `content/drafts/` is never imported, so it stays.
  for (const name of ["posts", "pages", "pictures", "pictures.json", "deleted.json"]) {
    await rm(join(content, name), { recursive: true, force: true });
  }
  await cp(folder, content, { recursive: true });
} finally {
  await rm(folder, { recursive: true, force: true });
}
for (const picture of lost) console.error(`${picture.address} has no file in the bucket, so it is not in the backup.`);
if (lost.length > 0) process.exitCode = 1;
console.log(`${tables.posts.length} posts and ${tables.pages.length} pages, ${pictures.length} pictures and ${tables.deleted.length} deleted written to content/ from the ${options.remote ? "live" : "local"} database.`);
