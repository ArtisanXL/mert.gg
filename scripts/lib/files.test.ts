import { expect, it } from "vitest";
import { parsePost } from "./content.ts";
import { toPostFile, toRows } from "./files.ts";

const row = {
  title: 'Say "hi": a test',
  description: "It's 100% # fine",
  translation_key: "k",
  status: "draft",
  is_featured: 1,
  noindex: 1,
  canonical_url: "https://example.com/a",
  image: "/a.png",
  published_at: "2026-04-21T00:00:00.000Z",
  revised_at: "2026-04-22T10:30:00.000Z",
  first_published_at: "2026-04-20T08:00:00.000Z",
  tags: '["edge","php"]',
  content_md: "---\n\nStarts with a line",
};

it("writes a post that reads back the same", () => {
  expect(parsePost(toPostFile(row), "en", "a")).toEqual({
    locale: "en",
    slug: "a",
    title: row.title,
    description: row.description,
    translationKey: "k",
    status: "draft",
    featured: true,
    noindex: true,
    canonical: row.canonical_url,
    image: row.image,
    publishedAt: row.published_at,
    revisedAt: row.revised_at,
    firstPublishedAt: row.first_published_at,
    tags: ["edge", "php"],
    markdown: row.content_md,
    wordCount: 5,
  });
});

it("leaves out what a post doesn't have", () => {
  const plain = {
    ...row, translation_key: null, status: "published", is_featured: 0, noindex: 0,
    canonical_url: null, image: null, revised_at: null, first_published_at: row.published_at, tags: "[]", content_md: "Text",
  };
  expect(toPostFile(plain)).toBe(
    `---\ntitle: "Say \\"hi\\": a test"\ndescription: "It's 100% # fine"\npubDate: 2026-04-21\n---\n\nText\n`,
  );
});

it("keeps a draft without a publish date", () => {
  const post = parsePost(toPostFile({ ...row, published_at: null, revised_at: null }), "en", "a");
  expect(post).toMatchObject({ status: "draft", publishedAt: null, revisedAt: null });
});

it("names each column of a raw result", () => {
  const results = { columns: ["slug", "tr"], rows: [["a", "A"]] };
  expect(toRows({ success: true, results })).toEqual([{ slug: "a", tr: "A" }]);
});
