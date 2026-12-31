import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { isPreview } from "~/mcp/host";
import { createStore } from "~/lib/store";

/**
 * How long Cloudflare may reuse a rendered page. An edited post shows up within
 * five minutes; after that a stale copy is served while a fresh one is rendered.
 */
const PAGE_CACHE = { maxAge: 300, swr: 86_400 };

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.store = createStore(env.DB);
  const response = await next();
  // Only complete pages: not 404s, and not `/`, whose redirect depends on the visitor.
  if (response.status === 200 && !isPreview(context.request)) context.cache.set(PAGE_CACHE);
  return response;
});
