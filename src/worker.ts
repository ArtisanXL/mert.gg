/** Entry point of the Worker: the MCP server on its own hostname, the site on every other, and the scheduled posts. */
import astro from "@astrojs/cloudflare/entrypoints/server";
import { cache, WorkerEntrypoint } from "cloudflare:workers";
import { isPicturePath } from "./lib/picture-use.ts";
import { createPictures } from "./lib/pictures.ts";
import type { PostSaver } from "./lib/save-post.ts";
import { isMcpHost } from "./mcp/host.ts";

const now = () => new Date();

/**
 * A class, because only then can a run of the cron trigger clear the page cache: through `ctx.exports`. With a plain
 * object Cloudflare reports success and clears nothing.
 */
export default class extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    const { env, ctx } = this;
    const { hostname, pathname } = new URL(request.url);
    const pictures = createPictures({ db: env.DB, bucket: env.SHARE_IMAGES, images: env.IMAGES, now });
    if (!isMcpHost(hostname, import.meta.env.DEV)) {
      if (isPicturePath(pathname) && ["GET", "HEAD"].includes(request.method)) return pictures.serve(request);
      return astro.fetch(request, env, ctx);
    }
    try {
      const { handleMcp } = await import("./mcp/index.ts");
      return await handleMcp(request, {
        db: env.DB,
        loadSaver: () => this.#loadSaver(),
        site: (page) => astro.fetch(page, env, ctx),
        pictures,
        fetchElsewhere: (address, init) => fetch(address, init),
        now,
      });
    } catch (error) {
      console.error(error);
      return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
    }
  }

  override async scheduled(): Promise<void> {
    const { publishScheduled } = await import("./lib/publish-scheduled.ts");
    await publishScheduled({ db: this.env.DB, loadSaver: () => this.#loadSaver(), now });
  }

  /** Any page can list a post, so all of them go. Throws when Cloudflare refuses. `astro dev` has no such cache. */
  async clearPages(): Promise<void> {
    if (import.meta.env.DEV) return;
    const { success, errors } = await cache.purge({ purgeEverything: true });
    if (!success) throw new Error(`The page cache was not cleared: ${JSON.stringify(errors)}`);
  }

  async #loadSaver(): Promise<PostSaver> {
    const { postSaver } = await import("./lib/save-post-worker.ts");
    const { default: self } = this.ctx.exports as unknown as { default: { clearPages(): Promise<void> } };
    return postSaver(this.env, () => self.clearPages());
  }
}
