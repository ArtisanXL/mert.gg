/**
 * Copies `content/` into D1. Safe to run again: rows are updated in place.
 * Without a `content/` folder, the local database gets `sample-content/`.
 *
 *   pnpm content:import            local database
 *   pnpm content:import --remote   the live database
 *   --prune     also delete what is no longer in `content/`
 *   --dry-run   check the files, write nothing
 */
import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import config from "../cloudflare.config.ts";
import { contentDir, findProblems, readContent } from "./lib/content.ts";
import { chunk, pruneStatements, toStatements } from "./lib/statements.ts";

const { values: options } = parseArgs({
  options: {
    remote: { type: "boolean", default: false },
    prune: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});

const root = join(import.meta.dirname, "..");
const content = await readContent(await contentDir(root, { sample: !options.remote }));
const problems = findProblems(content);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}

for (const post of content.posts) {
  if (post.status === "draft" || post.image) continue;
  const image = `public/${post.locale}/blog/${post.slug}/og.png`;
  await access(join(root, image)).catch(() => console.warn(`No ${image} yet, run \`pnpm og\`.`));
}

const statements = [...toStatements(content), ...(options.prune ? pruneStatements(content) : [])];
const summary = `${content.posts.length} posts, ${content.pages.length} pages, ${content.topics.length} topics, ${content.tags.length} tags`;
if (options["dry-run"]) {
  console.log(`${summary}: files are fine, nothing written.`);
  process.exit();
}

const run = promisify(execFile);
const databaseId = (config as { worker: { env: { DB: { id: string } } } }).worker.env.DB.id;
for (const group of chunk(statements)) {
  const args = ["exec", "cf", "d1", "raw", databaseId, "--batch", JSON.stringify(group)];
  if (!options.remote) args.push("--local");
  // Not the whole error: it repeats every statement.
  const { stdout } = await run("pnpm", args, { cwd: root, maxBuffer: 1e8 }).catch((error) => {
    throw new Error(`cf d1 raw failed: ${error.stderr || error.code}`);
  });
  const failed = (JSON.parse(stdout) as Array<{ success: boolean }>).filter((r) => !r.success);
  if (failed.length > 0) throw new Error(`D1 refused ${failed.length} statements:\n${stdout}`);
}
console.log(`${summary} written to the ${options.remote ? "live" : "local"} database.`);
