import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "~/i18n";
import { createPostSaver, type NewDraft, type PostRef, type SavingTools } from "./save-post.ts";
import { sampleDatabase } from "./test-database.ts";

const TODAY = "2026-06-01T10:00:00.000Z";
const LATER = "2026-07-01T10:00:00.000Z";
const text = { slug: "new-post", title: "New", description: "About it", markdown: "Two words" };
const typo = { revised: false };

let db: D1Database;
let tools: { [K in "render" | "draw" | "clearPages" | "put"]: ReturnType<typeof vi.fn> };
let time: string;
let saver: ReturnType<typeof createPostSaver>;

beforeEach(async () => {
  db = await sampleDatabase();
  time = TODAY;
  tools = {
    render: vi.fn(async (markdown: string) => ({ html: `<p>${markdown}</p>`, rawHtml: [] })),
    draw: vi.fn(async () => new Uint8Array([1])),
    clearPages: vi.fn(async () => {}),
    put: vi.fn(async () => {}),
  };
  saver = createPostSaver({
    db, render: tools.render, draw: tools.draw, clearPages: tools.clearPages,
    images: { put: tools.put, delete: async () => {} }, now: () => new Date(time),
  } as unknown as SavingTools);
});

const createDraft = async (locale: Locale, draft: NewDraft) => (await saver.createDrafts([{ locale, draft }]))[0]!;
const row = (id: number) => db.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first<Record<string, unknown>>();
const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");
const copies = async (id: number) =>
  (await db.prepare("SELECT body FROM previous_copies WHERE kind = 'post' AND subject = ? ORDER BY id").bind(String(id)).all<{ body: string }>())
    .results.map(({ body }) => JSON.parse(body));
const sample = async (slug = "sample-post"): Promise<PostRef> =>
  (await db.prepare("SELECT id, revision FROM posts WHERE locale = 'en' AND slug = ?").bind(slug).first<PostRef>())!;

describe("a new draft", () => {
  it("is saved with its HTML, tags and no dates", async () => {
    const saved = await createDraft("en", { ...text, tags: ["edge"] });
    expect(saved).toMatchObject({ revision: 1, status: "draft", publishedAt: null, shareImage: "not needed", pageCache: "not needed" });
    expect(await row(saved.id)).toMatchObject({
      status: "draft", content_html: "<p>Two words</p>", word_count: 2, published_at: null, first_published_at: null,
    });
    expect(await db.prepare("SELECT count(*) AS n FROM post_tags WHERE post_id = ?").bind(saved.id).first("n")).toBe(1);
    expect(tools.clearPages).not.toHaveBeenCalled();
  });

  it("is refused with every mistake in it", async () => {
    const before = await count("posts");
    await expect(createDraft("en", { ...text, slug: "Not good", title: " ", markdown: "" })).rejects.toMatchObject({
      reason: "invalid",
      message: '"title" should be a string, "slug" can only have a-z, 0-9 and single hyphens between them, "markdown" is empty',
    });
    await expect(createDraft("en", { ...text, tags: ["nope"] })).rejects.toThrow('tag "nope" does not exist');
    await expect(createDraft("en", { ...text, tags: ["edge", "edge"] })).rejects.toThrow("the same tag twice");
    await expect(createDraft("en", { ...text, translationKey: "sample" })).rejects.toThrow("is also on en/sample-post");
    expect(await count("posts")).toBe(before);
  });

  it("can't take an address that is in use", async () => {
    await expect(createDraft("en", { ...text, slug: "sample-post" })).rejects.toMatchObject({ reason: "address taken" });
    expect((await createDraft("tr", { ...text, slug: "sample-post" })).slug).toBe("sample-post");
  });
});

describe("a change", () => {
  it("keeps the previous copy, and only touches what it names", async () => {
    const post = await sample();
    const before = (await row(post.id))!;
    const saved = await saver.change(post, { title: "Other" }, typo);
    expect(saved.revision).toBe(post.revision + 1);
    expect(await row(post.id)).toMatchObject({ title: "Other", description: before.description, content_md: before.content_md });
    const [copy, ...more] = await copies(post.id);
    expect(more).toEqual([]);
    expect(copy).toMatchObject({ title: before.title, markdown: before.content_md, status: "published", featured: before.is_featured === 1 });
    expect(copy.tags.length).toBeGreaterThan(0);
  });

  it("is refused when the post was changed since it was read", async () => {
    const post = await sample();
    await saver.change(post, { title: "First" }, typo);
    await expect(saver.change(post, { title: "Second" }, typo)).rejects.toMatchObject({ reason: "changed" });
    expect((await row(post.id))!.title).toBe("First");
  });

  it("lets one of two saves at the same time through, whole", async () => {
    const post = await sample();
    let bothRead = () => {};
    const together = new Promise<void>((resolve) => (bothRead = resolve));
    tools.render.mockImplementation(async (markdown: string) => {
      if (tools.render.mock.calls.length === 2) bothRead();
      await together;
      return { html: markdown, rawHtml: [] };
    });
    const results = await Promise.allSettled([
      saver.change(post, { title: "A", tags: ["edge"] }, typo),
      saver.change(post, { title: "B", tags: [] }, typo),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { reason: "changed" } });
    const first = results[0]!.status === "fulfilled";
    expect(await row(post.id)).toMatchObject({ title: first ? "A" : "B", revision: post.revision + 1 });
    expect(await db.prepare("SELECT count(*) AS n FROM post_tags WHERE post_id = ?").bind(post.id).first("n")).toBe(first ? 1 : 0);
    expect(await copies(post.id)).toHaveLength(1);
  });

  it("leaves everything as it was when a later part fails", async () => {
    const draft = await createDraft("en", text);
    await expect(saver.change(draft, { slug: "sample-post", title: "X" }, typo)).rejects.toMatchObject({ reason: "address taken" });
    expect(await row(draft.id)).toMatchObject({ slug: "new-post", title: "New", revision: 1 });
    expect(await copies(draft.id)).toEqual([]);
  });

  it("is refused when it changes nothing, or the post is not there", async () => {
    const post = await sample();
    await expect(saver.change(post, {}, typo)).rejects.toThrow("changes nothing");
    await expect(saver.change({ id: 999, revision: 1 }, { title: "X" }, typo)).rejects.toMatchObject({ reason: "missing" });
    expect(await copies(post.id)).toEqual([]);
  });
});

describe("linking a counterpart", () => {
  const turkish = { ...text, slug: "yeni", translationKey: "pair" };

  it("saves both sides together, and keeps a copy of the counterpart", async () => {
    const english = await createDraft("en", text);
    await saver.createDrafts([{ locale: "tr", draft: turkish }], { counterpart: english });
    expect(await row(english.id)).toMatchObject({ translation_key: "pair", revision: 2 });
    expect(await copies(english.id)).toMatchObject([{ translationKey: null }]);
  });

  it("writes nothing when the counterpart changed in the meantime", async () => {
    const english = await createDraft("en", text);
    const other = await createDraft("tr", { ...turkish, slug: "eski", translationKey: null });
    await saver.change(english, { title: "Changed" }, typo);
    const before = await count("posts");
    await expect(saver.createDrafts([{ locale: "tr", draft: turkish }], { counterpart: english })).rejects.toMatchObject({ reason: "changed" });
    await expect(saver.change(other, { translationKey: "pair" }, { revised: false, counterpart: english })).rejects.toMatchObject({ reason: "changed" });
    expect(await count("posts")).toBe(before);
    expect(await row(other.id)).toMatchObject({ translation_key: null, revision: 1 });
  });

  it("gives a post one counterpart, also when two are saved at the same time", async () => {
    await createDraft("en", { ...text, translationKey: "pair" });
    const results = await Promise.allSettled([createDraft("tr", turkish), createDraft("tr", { ...turkish, slug: "baska" })]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { reason: "changed" } });
    expect(await db.prepare("SELECT count(*) AS n FROM posts WHERE translation_key = 'pair' AND locale = 'tr'").first("n")).toBe(1);
  });
});

describe("dates and address", () => {
  it("dates a post when it is first published, and keeps that date", async () => {
    let post = await saver.change(await sample("sample-draft"), { status: "published" }, typo);
    expect(post).toMatchObject({ publishedAt: TODAY, revisedAt: null });
    time = LATER;
    post = await saver.change(post, { status: "draft" }, typo);
    post = await saver.change(post, { status: "published" }, typo);
    expect(post).toMatchObject({ publishedAt: TODAY, revisedAt: null });
  });

  it("moves the revised date only when a published post says something else", async () => {
    let post = await saver.change(await createDraft("en", text), { markdown: "More of it" }, { revised: true });
    expect(post.revisedAt).toBeNull();
    post = await saver.change(post, { status: "published" }, { revised: true });
    expect(post.revisedAt).toBeNull();
    time = LATER;
    post = await saver.change(post, { title: "Typo" }, typo);
    expect(post.revisedAt).toBeNull();
    post = await saver.change(post, { featured: true }, { revised: true });
    expect(post.revisedAt).toBeNull();
    post = await saver.change(post, { markdown: "Something else" }, { revised: true });
    expect(post).toMatchObject({ publishedAt: TODAY, revisedAt: LATER });
  });

  it("keeps the address once published, also as a draft again", async () => {
    let post = await saver.change(await createDraft("en", text), { slug: "better" }, typo);
    expect(post.slug).toBe("better");
    post = await saver.change(post, { status: "published" }, typo);
    await expect(saver.change(post, { slug: "worse" }, typo)).rejects.toThrow("its address can't change");
    post = await saver.change(post, { status: "draft" }, typo);
    await expect(saver.change(post, { slug: "worse" }, typo)).rejects.toThrow("its address can't change");
  });
});

describe("share image and page cache", () => {
  it("draws when published, and when the title or a shown tag changes", async () => {
    let post = await saver.change(await createDraft("en", { ...text, tags: ["edge"] }), { status: "published" }, typo);
    expect(post).toMatchObject({ shareImage: "done", pageCache: "done" });
    expect(tools.draw).toHaveBeenLastCalledWith({ title: "New", tags: ["Edge"], locale: "en" });
    expect(tools.put.mock.lastCall![0]).toBe("en/blog/new-post/og.png");

    post = await saver.change(post, { markdown: "Only the text" }, typo);
    expect(post).toMatchObject({ shareImage: "not needed", pageCache: "done" });
    post = await saver.change(post, { title: "Newer" }, typo);
    expect(post.shareImage).toBe("done");
    post = await saver.change(post, { tags: [] }, typo);
    expect(post.shareImage).toBe("done");
    post = await saver.change(post, { image: "/own.png", title: "Newest" }, typo);
    expect(post.shareImage).toBe("not needed");
    post = await saver.change(post, { image: null }, typo);
    expect(post.shareImage).toBe("done");
    post = await saver.change(post, { status: "draft" }, typo);
    expect(post).toMatchObject({ shareImage: "not needed", pageCache: "done" });
    post = await saver.change(post, { title: "Hidden" }, typo);
    expect(post).toMatchObject({ shareImage: "not needed", pageCache: "not needed" });
  });

  it("saves the post even when both fail, and says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    tools.draw.mockRejectedValue(new Error("no memory"));
    tools.clearPages.mockRejectedValue(new Error("too many"));
    const post = await saver.change(await sample(), { title: "Saved" }, typo);
    expect(post).toMatchObject({ shareImage: "failed", pageCache: "failed" });
    expect((await row(post.id))!.title).toBe("Saved");
  });
});
