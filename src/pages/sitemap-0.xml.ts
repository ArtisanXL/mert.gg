import type { APIContext } from "astro";
import { renderSitemap, sitemapEntries } from "~/lib/sitemap";

export async function GET({ locals: { store } }: APIContext) {
  const [tr, en, topics] = await Promise.all([
    store.posts("tr"),
    store.posts("en"),
    store.topics("en"),
  ]);
  return new Response(renderSitemap(sitemapEntries({ tr, en }, topics)), {
    headers: { "Content-Type": "application/xml" },
  });
}
