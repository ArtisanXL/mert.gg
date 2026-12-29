import { SITE } from "~/consts";
import { LOCALES, type Locale, localePath } from "~/i18n";
import { countTags, getPostUrl, type Post } from "~/lib/posts";
import type { Topic } from "~/lib/topics";

const HREFLANG: Record<Locale, string> = { tr: "tr-TR", en: "en-US" };
const STATIC_PATHS = ["/", "/about", "/blog", "/colophon", "/cv", "/tags", "/topics"];

interface Entry {
  path: string;
  lastmod?: Date;
  alternates: Array<{ lang: string; path: string }>;
}

/** Every indexable URL, sorted by address, each with its counterpart in the other language. */
export function sitemapEntries(posts: Record<Locale, Post[]>, topics: Topic[]): Entry[] {
  const entries: Entry[] = [];
  const root = { lang: HREFLANG.tr, path: "/" };
  const home = [root, ...LOCALES.map((l) => ({ lang: HREFLANG[l], path: localePath(l) }))];
  entries.push({ path: "/", alternates: home });

  const published: Record<Locale, Set<string>> = {
    tr: new Set(countTags(posts.tr).map((tag) => tag.slug)),
    en: new Set(countTags(posts.en).map((tag) => tag.slug)),
  };

  for (const locale of LOCALES) {
    for (const path of STATIC_PATHS) {
      entries.push({
        path: localePath(locale, path),
        alternates:
          path === "/"
            ? home
            : LOCALES.map((l) => ({ lang: HREFLANG[l], path: localePath(l, path) })),
      });
    }
    for (const topic of topics) {
      const path = `/topics/${topic.slug}`;
      entries.push({
        path: localePath(locale, path),
        alternates: LOCALES.map((l) => ({ lang: HREFLANG[l], path: localePath(l, path) })),
      });
    }
    for (const slug of published[locale]) {
      const path = `/tags/${encodeURIComponent(slug)}`;
      entries.push({
        path: localePath(locale, path),
        alternates: LOCALES.filter((l) => published[l].has(slug)).map((l) => ({
          lang: HREFLANG[l],
          path: localePath(l, path),
        })),
      });
    }
    for (const post of posts[locale]) {
      if (post.noindex) continue;
      const versions = LOCALES.flatMap((l) =>
        posts[l].filter((p) =>
          post.translationKey ? p.translationKey === post.translationKey : p === post,
        ),
      );
      entries.push({
        path: getPostUrl(post),
        lastmod: post.updatedDate ?? post.pubDate,
        alternates: versions.map((p) => ({ lang: HREFLANG[p.locale], path: getPostUrl(p) })),
      });
    }
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>${body}`;

/** Paths are already percent-encoded and hold no character XML would need escaped. */
export function renderSitemap(entries: Entry[]): string {
  const urls = entries.map(({ path, lastmod, alternates }) => {
    const links = alternates.length > 1 ? alternates : [];
    return [
      `<url><loc>${SITE.url}${path}</loc>`,
      lastmod ? `<lastmod>${lastmod.toISOString()}</lastmod>` : "",
      `<changefreq>weekly</changefreq><priority>0.7</priority>`,
      ...links.map((a) => `<xhtml:link rel="alternate" hreflang="${a.lang}" href="${SITE.url}${a.path}"/>`),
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
