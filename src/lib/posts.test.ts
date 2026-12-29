import { describe, expect, it } from "vitest";
import { counterpartSlug, countTags, readingMinutes, type Post } from "./posts";
import { findRelated } from "./related";
import { renderSitemap, sitemapEntries } from "./sitemap";
import { isInTopic } from "./topics";

let id = 0;
const post = (fields: Partial<Post> & { slug: string }, ...tags: string[]): Post => ({
  id: ++id,
  locale: "tr",
  title: fields.slug,
  description: "",
  pubDate: new Date("2026-01-01"),
  featured: false,
  noindex: false,
  wordCount: 100,
  tags: tags.map((slug) => ({ slug, label: slug.toUpperCase() })),
  ...fields,
});

describe("tags and topics", () => {
  const posts = [post({ slug: "a" }, "php", "edge"), post({ slug: "b" }, "edge")];

  it("lists the most used tag first", () => {
    expect(countTags(posts)).toEqual([
      { slug: "edge", label: "EDGE", count: 2 },
      { slug: "php", label: "PHP", count: 1 },
    ]);
  });

  it("needs every matchAll tag and one matchAny tag", () => {
    const topic = { slug: "t", title: "", description: "", intro: "", matchAll: ["edge"], matchAny: ["php", "js"] };
    expect(posts.map((p) => isInTopic(p, topic))).toEqual([true, false]);
    expect(posts.map((p) => isInTopic(p, { ...topic, matchAny: [] }))).toEqual([true, true]);
  });
});

it("never shows a reading time of zero", () => {
  expect(readingMinutes({ wordCount: 3 })).toBe(1);
  expect(readingMinutes({ wordCount: 520 })).toBe(3);
});

it("links translations by key", () => {
  const tr = post({ slug: "soguk", translationKey: "cold" });
  const en = post({ slug: "cold", locale: "en", translationKey: "cold" });
  expect(counterpartSlug(tr, [post({ slug: "x", locale: "en" }), en])).toBe("cold");
  expect(counterpartSlug(post({ slug: "alone" }), [en])).toBeUndefined();
});

it("relates posts of the same language by shared tags", () => {
  const current = post({ slug: "me" }, "php", "edge");
  const close = post({ slug: "close" }, "php", "edge");
  const far = post({ slug: "far" }, "php", "db", "ops");
  const english = post({ slug: "english", locale: "en" }, "php", "edge");
  const none = post({ slug: "none" }, "db");
  const related = findRelated(current, [current, far, none, english, close]);
  expect(related.map((r) => r.post.slug)).toEqual(["close", "far"]);
});

describe("sitemap", () => {
  const tr = [post({ slug: "soguk", translationKey: "cold", updatedDate: new Date("2026-02-01") }, "yazılım")];
  const en = [
    post({ slug: "cold", locale: "en", translationKey: "cold" }),
    post({ slug: "hidden", locale: "en", noindex: true }),
  ];
  const xml = renderSitemap(sitemapEntries({ tr, en }, []));

  it("pairs translations, encodes addresses and skips hidden posts", () => {
    expect(xml).toContain("<loc>https://mert.gg/tr/tags/yaz%C4%B1l%C4%B1m/</loc>");
    expect(xml).toContain("<loc>https://mert.gg/tr/blog/soguk/</loc><lastmod>2026-02-01T00:00:00.000Z</lastmod>");
    expect(xml).toContain('hreflang="en-US" href="https://mert.gg/en/blog/cold/"');
    expect(xml).not.toContain("hidden");
  });
});
