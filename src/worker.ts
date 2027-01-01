/** Entry point of the Worker: the MCP server on its own hostname, the site on every other. */
import astro from "@astrojs/cloudflare/entrypoints/server";
import { isPicturePath } from "./lib/picture-use.ts";
import { createPictures } from "./lib/pictures.ts";
import { isMcpHost } from "./mcp/host.ts";

export default {
  async fetch(request, env, ctx) {
    const { hostname, pathname } = new URL(request.url);
    const now = () => new Date();
    const pictures = createPictures({ db: env.DB, bucket: env.SHARE_IMAGES, images: env.IMAGES, now });
    if (!isMcpHost(hostname, import.meta.env.DEV)) {
      if (isPicturePath(pathname) && ["GET", "HEAD"].includes(request.method)) return pictures.serve(request);
      return astro.fetch(request, env, ctx);
    }
    try {
      const { handleMcp } = await import("./mcp/index.ts");
      return await handleMcp(request, {
        db: env.DB,
        loadSaver: async () => (await import("./lib/save-post-worker.ts")).postSaver(env),
        site: (page) => astro.fetch(page, env, ctx),
        pictures,
        fetchElsewhere: (address, init) => fetch(address, init),
        now,
      });
    } catch (error) {
      console.error(error);
      return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
    }
  },
} satisfies ExportedHandler<Env>;
