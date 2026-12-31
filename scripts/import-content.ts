/**
 * Copies `content/`, or `sample-content/` without it, into the local database.
 * Safe to run again: rows are updated in place. The live content changes only
 * through the MCP server.
 *
 *   pnpm content:import
 *   --dry-run   check the files, write nothing
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import config from "../cloudflare.config.ts";
import { putLocalObject, storedKeys } from "./lib/bucket.ts";
import { contentDir, findProblems, readContent } from "./lib/content.ts";
import { chunk, toStatements } from "./lib/statements.ts";

const { values: options } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
  },
});

const root = join(import.meta.dirname, "..");
const folder = await contentDir(root);
const content = await readContent(folder);
const problems = findProblems(content);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const summary = `${content.posts.length} posts, ${content.pages.length} pages, ${content.topics.length} topics, ${content.tags.length} tags, ${content.pictures.length} pictures, ${content.deleted.length} deleted`;
if (options["dry-run"]) {
  console.log(`${summary}: files are fine, nothing written.`);
  process.exit();
}

const run = promisify(execFile);
const databaseId = (config as { worker: { env: { DB: { id: string } } } }).worker.env.DB.id;
for (const group of chunk(toStatements(content))) {
  const args = ["exec", "cf", "d1", "raw", databaseId, "--batch", JSON.stringify(group), "--local"];
  // Not the whole error: it repeats every statement.
  const { stdout } = await run("pnpm", args, { cwd: root, maxBuffer: 1e8 }).catch((error) => {
    throw new Error(`cf d1 raw failed: ${error.stderr || error.code}`);
  });
  const failed = (JSON.parse(stdout) as Array<{ success: boolean }>).filter((r) => !r.success);
  if (failed.length > 0) throw new Error(`D1 refused ${failed.length} statements:\n${stdout}`);
}
if (content.pictures.length > 0) {
  const stored = storedKeys({ prefix: "pictures/" });
  for (const { address } of content.pictures) {
    const key = address.slice(1);
    if (!stored.has(key)) putLocalObject(key, join(folder, key), "image/webp");
  }
}
console.log(`${summary} written to the local database.`);
console.log("After adding a post, draw its share image: pnpm og");
