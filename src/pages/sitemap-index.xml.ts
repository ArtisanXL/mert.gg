import { renderSitemapIndex } from "~/lib/sitemap";

export const GET = () =>
  new Response(renderSitemapIndex(), { headers: { "Content-Type": "application/xml" } });
