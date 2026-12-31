/** The R2 bucket with the pictures and share images, through `cf`. */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import config from "../../cloudflare.config.ts";

const root = join(import.meta.dirname, "../..");
const bucket = (config as { worker: { env: { SHARE_IMAGES: { name: string } } } }).worker.env.SHARE_IMAGES.name;

function objects(args: string[], { remote = false } = {}): Buffer {
  const all = ["exec", "cf", "r2", "objects", ...args, "--bucket-name", bucket, ...(remote ? [] : ["--local"])];
  const { status, stdout } = spawnSync("pnpm", all, { cwd: root, maxBuffer: 1e8, stdio: ["ignore", "pipe", "inherit"] });
  if (status !== 0) throw new Error(`cf r2 objects ${args[0]} failed.`);
  return stdout;
}

/** The keys that start with `prefix`. */
export function storedKeys({ prefix = "", remote = false } = {}): Set<string> {
  const size = 1000;
  const keys: string[] = [];
  for (;;) {
    const after = keys.at(-1);
    const args = ["list", "--per-page", `${size}`];
    if (prefix) args.push("--prefix", prefix);
    if (after) args.push("--start-after", after);
    const page = JSON.parse(objects(args, { remote }).toString()) as { key: string }[];
    keys.push(...page.map((object) => object.key));
    if (page.length < size) return new Set(keys);
  }
}

export const getObject = (key: string, options: { remote: boolean }): Buffer => objects(["get", key], options);

/** Only into local storage: no script writes to the live bucket. */
export function putLocalObject(key: string, file: string, contentType: string): void {
  objects(["put", key, "--file", file, "--content-type", contentType]);
}
