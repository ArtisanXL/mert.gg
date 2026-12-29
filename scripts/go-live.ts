/**
 * Puts the site online from the owner's own computer: saves a way back, fills
 * the live database, checks it, deploys. It never deletes a post and never
 * touches the mert.gg address; that is moved by hand afterwards.
 *
 *   pnpm go-live
 *   --replace-worker   go on when a Worker with this name already exists
 *   --local            rehearse: local database, `cf deploy --dry-run`
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import config from "../cloudflare.config.ts";
import { contentDir, readContent } from "./lib/content.ts";
import { comparePosts, postKeys, type RawResult } from "./lib/live-posts.ts";

const { values: options } = parseArgs({
  options: {
    local: { type: "boolean", default: false },
    "replace-worker": { type: "boolean", default: false },
  },
});

if (!options.local) await import("./require-author.ts");

const root = join(import.meta.dirname, "..");
const { worker } = config as { worker: { name: string; env: { DB: { id: string; name: string } } } };
const database = worker.env.DB;
const where = options.local ? ["--local"] : [];
let written = false;

function stop(reason: string): never {
  console.error(`\nDurdum: ${reason}`);
  console.error(written ? "Canlı D1'e yazma başlamıştı. mert.gg adresi değişmedi, eski site yayında." : "Canlıda hiçbir şey değişmedi.");
  process.exit(1);
}

/** Runs a command and shows what it prints. */
function show(command: string, args: string[]): void {
  const { status } = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (status !== 0) stop(`"${[command, ...args].join(" ")}" başarısız oldu.`);
}
const pnpm = (...args: string[]) => show("pnpm", args);

/** Runs a cf command that prints JSON. No stdin, so cf fails instead of asking a question nobody sees. */
function ask<T>(...args: string[]): T {
  const { status, stdout } = spawnSync("pnpm", ["exec", "cf", ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1e8,
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (status !== 0) stop(`"cf ${args.join(" ")}" başarısız oldu.`);
  return JSON.parse(stdout) as T;
}
function query(sql: string): RawResult {
  const [result] = ask<RawResult[]>("d1", "raw", database.id, "--sql", sql, ...where);
  return result?.success ? result : stop("D1 sorguya yanıt vermedi.");
}

const { posts } = await readContent(await contentDir(root, { sample: options.local }));

if (!options.local) {
  const who = ask<{ authenticated: boolean }>("auth", "whoami");
  if (!who.authenticated) stop("Cloudflare'e giriş yapılmamış. Önce: pnpm exec cf auth login");
  show("pnpm", ["exec", "cf", "auth", "whoami"]);

  const names: string[] = [];
  for (let page = 1; ; page++) {
    const list = ask<{ name: string }[]>("workers", "list", "--order-by", "name", "--per-page", "100", "--page", `${page}`);
    names.push(...list.map((item) => item.name));
    if (list.length < 100) break;
  }
  console.log(`\nHesaptaki Worker'lar: ${names.join(", ") || "yok"}`);
  if (names.includes(worker.name) && !options["replace-worker"]) {
    stop(`"${worker.name}" adında bir Worker zaten var, yayın onun üzerine yazar. Eminsen: pnpm go-live --replace-worker`);
  }
}

// Look before writing: a post that is only in the database would show up on the new site.
const hasPosts = query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'posts'").results.rows.length > 0;
const before = hasPosts ? postKeys(query("SELECT * FROM posts")) : [];
const { extra } = comparePosts(before, posts);
if (extra.length > 0) stop(`${database.name} içinde dosyası olmayan yazılar var: ${extra.join(", ")}`);
console.log(`\n${database.name}: şu an ${before.length} yazı var, ${posts.length} yazı olacak.`);

if (!options.local) {
  const { bookmark } = ask<{ bookmark?: string }>("d1", "time-travel", "get-bookmark", database.id);
  if (!bookmark) stop("D1 geri dönüş noktası alınamadı.");
  console.log(`\nD1'i bu ana döndürmek için bu satırı sakla:\n  pnpm exec cf d1 time-travel restore ${database.id} --bookmark ${bookmark}`);

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`\nİçerik canlı D1'e yazılıp "${worker.name}" yayınlansın mı? (evet/hayır) `);
  prompt.close();
  if (answer.trim().toLocaleLowerCase("tr") !== "evet") stop("onay verilmedi.");
  written = true;
}

pnpm("exec", "cf", "d1", "migrations", "apply", database.id, ...where);
pnpm("content:import", ...(options.local ? [] : ["--remote"]));

const after = postKeys(query("SELECT locale, slug FROM posts"));
const difference = comparePosts(after, posts);
if (difference.extra.length > 0 || difference.missing.length > 0) {
  stop(`yazılar tutmuyor. Fazla: ${difference.extra.join(", ") || "yok"}. Eksik: ${difference.missing.join(", ") || "yok"}.`);
}
console.log(`\nD1'de ${after.length} yazı var, dosyalarla aynı.`);

pnpm("exec", "cf", "deploy", ...(options.local ? ["--dry-run"] : []));
console.log(
  options.local
    ? "\nProva bitti, canlıya dokunulmadı."
    : `\nYeni site yayında, ama mert.gg hâlâ eski sitede. Önce "${worker.name}" Worker'ının workers.dev adresinde bak, sonra adresi panelden taşı.`,
);
