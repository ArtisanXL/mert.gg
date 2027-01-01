import type { APIContext } from "astro";
import { beforeAll, describe, expect, it } from "vitest";
import { GET as feed } from "../pages/[lang]/rss.xml.ts";
import { GET as llms } from "../pages/llms.txt.ts";
import { GET as sitemap } from "../pages/sitemap-0.xml.ts";
import { postsAt } from "../mcp/preview.ts";
import { createPostSaver } from "./save-post.ts";
import { createStore, type Store } from "./store.ts";
import { sampleDatabase } from "./test-database.ts";

let store: Store;
beforeAll(async () => {
  const db = await sampleDatabase();
  const saver = createPostSaver({
    db,
    images: { put: async () => null as never, delete: async () => {} },
    render: async (markdown) => ({ html: markdown, rawHtml: [] }),
    draw: async () => new Uint8Array(),
    clearPages: async () => {},
  });
  await db.prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES ('secret-tag', 'secret-tag', 'secret-tag')").all();
  for (const locale of ["tr", "en"] as const) {
    await saver.createDrafts([{ locale, draft: {
      slug: "secret-post", title: "secret-post", description: "secret-post", markdown: "secret-post", tags: ["edge", "secret-tag"], featured: true,
    } }]);
  }
  store = createStore(db);
});

describe("a draft", () => {
  it.each(["tr", "en"] as const)("is in no list in %s", async (locale) => {
    const posts = await store.posts(locale);
    expect(posts.length).toBeGreaterThan(0);
    expect(JSON.stringify(posts)).not.toContain("secret");
  });

  it("is in no feed, sitemap or llms.txt", async () => {
    const context = (lang?: string) => ({ params: { lang }, locals: { store } }) as unknown as APIContext;
    const answers = {
      "Turkish feed": await feed(context("tr")),
      "English feed": await feed(context("en")),
      sitemap: await sitemap(context()),
      "llms.txt": await llms(context()),
    };
    for (const [name, response] of Object.entries(answers)) {
      const text = await response.text();
      expect(text, name).toMatch(/sample-post|ornek-yazi/);
      expect(text, name).not.toContain("secret");
    }
  });

  it("has no page on any hostname but the MCP one", async () => {
    const slugs = async (origin: string) =>
      (await postsAt(store, { url: `${origin}/en/blog/secret-post/`, locale: "en", slug: "secret-post", dev: false })).map(({ slug }) => slug);
    for (const origin of ["https://mert.gg", "https://web.example.workers.dev", "http://mcp.localhost:4321"]) {
      expect(await slugs(origin), origin).toEqual(["sample-post"]);
    }
    expect(await slugs("https://mcp.mert.gg")).toContain("secret-post");
  });

  it("is in the preview's list where it would be if it was published now", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    const posts = await store.postsWithDraft("en", "secret-post", now);
    expect(posts.map(({ slug }) => slug)).toEqual(["secret-post", "sample-post"]);
    expect(posts[0]).toMatchObject({ pubDate: now, tags: [{ slug: "edge" }, { slug: "secret-tag" }] });
    expect((await store.postsWithDraft("en", "sample-draft", now))[0]).toMatchObject({ slug: "sample-draft", pubDate: now });
    expect(await store.postsWithDraft("en", "nope", now)).toEqual(await store.posts("en"));
    expect(JSON.stringify(await store.posts("en"))).not.toContain("secret");
  });

  it("keeps its first date in the preview when it was published before", async () => {
    const db = await sampleDatabase();
    await db.prepare("UPDATE posts SET status = 'draft' WHERE slug = 'sample-post'").all();
    const [post] = await createStore(db).postsWithDraft("en", "sample-post", new Date("2026-12-01T00:00:00Z"));
    expect(post!.pubDate).toEqual(new Date("2026-01-02T00:00:00Z"));
  });
});
