/** Entry point of the Worker: the MCP server on its own hostname, the site on every other. */
import astro from "@astrojs/cloudflare/entrypoints/server";
import { isMcpHost } from "./mcp/host.ts";

export default {
  async fetch(request, env, ctx) {
    if (!isMcpHost(new URL(request.url).hostname, import.meta.env.DEV)) return astro.fetch(request, env, ctx);
    try {
      const { handleMcp } = await import("./mcp/index.ts");
      return await handleMcp(request, {
        db: env.DB,
        loadSaver: async () => (await import("./lib/save-post-worker.ts")).postSaver(env),
        site: (page) => astro.fetch(page, env, ctx),
      });
    } catch (error) {
      console.error(error);
      return new Response("Internal error", { status: 500, headers: { "Cache-Control": "no-store" } });
    }
  },
} satisfies ExportedHandler<Env>;
