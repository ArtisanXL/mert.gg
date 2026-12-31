import { SITE } from "~/consts";
import { LOCALES, type Locale, otherLocale } from "~/i18n";
import { type Alternate, type Languages, languagesOfPage, languagesOfPost, languagesOfTag } from "~/lib/languages";
import { countTags, type Post } from "~/lib/posts";
import type { Topic } from "~/lib/topics";

const STATIC_PATHS = ["/", "/about", "/blog", "/colophon", "/cv", "/tags", "/topics"];

interface Entry {
  path: string;
  lastmod?: Date;
  alternates: Alternate[];
}

/** Every indexable URL, sorted by address, each with its counterpart in the other language. */
export function sitemapEntries(posts: Record<Locale, Post[]>, topics: Topic[]): Entry[] {
  const entries: Entry[] = [{ path: "/", alternates: languagesOfPage("/").alternates }];
  for (const locale of LOCALES) {
    const add = ({ paths, alternates }: Languages, lastmod?: Date) =>
      entries.push({ path: paths[locale]!, lastmod, alternates });
    for (const path of STATIC_PATHS) add(languagesOfPage(path));
    for (const topic of topics) add(languagesOfPage(`/topics/${topic.slug}`));
    for (const { slug } of countTags(posts[locale])) add(languagesOfTag(slug, posts));
    for (const post of posts[locale]) {
      if (!post.noindex) add(languagesOfPost(post, posts[otherLocale(locale)]), post.updatedDate ?? post.pubDate);
    }
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>${body}`;

/** Paths are already percent-encoded and hold no character XML would need escaped. */
export function renderSitemap(entries: Entry[]): string {
  const urls = entries.map(({ path, lastmod, alternates }) => {
    return [
      `<url><loc>${SITE.url}${path}</loc>`,
      lastmod ? `<lastmod>${lastmod.toISOString()}</lastmod>` : "",
      `<changefreq>weekly</changefreq><priority>0.7</priority>`,
      ...alternates.map((a) => `<xhtml:link rel="alternate" hreflang="${a.lang}" href="${SITE.url}${a.path}"/>`),
      `</url>`,
    ].join("");
  });
  return xml(
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join("")}</urlset>`,
  );
}

export function renderSitemapIndex(): string {
  return xml(
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${SITE.url}/sitemap-0.xml</loc></sitemap></sitemapindex>`,
  );
}
