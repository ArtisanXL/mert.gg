/**
 * Writes what is in D1 to `content/`, to edit it there and import it again.
 *
 *   pnpm content:export --remote   from the live database
 *   pnpm content:export            from the local database
 *   --force     replace the posts and pages already in `content/`
 */
import { spawnSync } from "node:child_process";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import config from "../cloudflare.config.ts";
import { QUERIES, toFiles, toRows, type Tables } from "./lib/files.ts";
import type { RawResult } from "./lib/live-posts.ts";

const { values: options } = parseArgs({
  options: { remote: { type: "boolean", default: false }, force: { type: "boolean", default: false } },
});

const root = join(import.meta.dirname, "..");
const content = join(root, "content");
const exists = await access(content).then(() => true, () => false);
if (exists && !options.force) {
  console.error("content/ is already here, and may hold changes that are not in D1 yet. Import them, or add --force to replace them.");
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

// `content/drafts/` is never imported, so it stays.
for (const folder of ["posts", "pages"]) await rm(join(content, folder), { recursive: true, force: true });
for (const [path, text] of toFiles(tables)) {
  await mkdir(dirname(join(content, path)), { recursive: true });
  await writeFile(join(content, path), text);
}
console.log(`${tables.posts.length} posts and ${tables.pages.length} pages written to content/ from the ${options.remote ? "live" : "local"} database.`);
