import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "~/i18n";
import { createPostSaver, type PostSaver, type SavedPost } from "~/lib/save-post";
import { sampleDatabase } from "~/lib/test-database";
import { createProposals } from "./proposals.ts";

const START = new Date("2026-06-01T10:00:00.000Z");
const minutesLater = (minutes: number) => new Date(START.valueOf() + minutes * 60_000);
const typo = { typo: true };
const rewrite = { typo: false };

let db: D1Database;
let time: Date;
let saver: PostSaver;
let proposals: ReturnType<typeof createProposals>;
const draw = vi.fn(async (_: unknown) => new Uint8Array([1]));
const put = vi.fn();
const clearPages = vi.fn(async () => {});

beforeEach(async () => {
  vi.clearAllMocks();
  db = await sampleDatabase();
  time = START;
  const now = () => time;
  saver = createPostSaver({ db, images: { put }, render: async (markdown) => `<p>${markdown}</p>`, draw, clearPages, now });
  proposals = createProposals(db, async () => saver, now);
});

const row = (slug: string) => db.prepare("SELECT * FROM posts WHERE slug = ?").bind(slug).first<Record<string, unknown>>();
const everything = async () =>
  JSON.stringify(await Promise.all(["posts", "post_tags", "tags", "previous_copies"].map(async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results)));

const post = async (slug: string, changes: Parameters<typeof proposals.post>[1], how = rewrite, locale: Locale = "en") =>
  proposals.post({ locale, slug, revision: (await row(slug))!.revision as number }, changes, how);

async function published(slug: string, { featured = false, locale = "en" as Locale, at = time } = {}): Promise<SavedPost> {
  time = at;
  const [draft] = await saver.createDrafts([{ locale, draft: { slug, title: slug, description: "About it", markdown: "Text", featured } }]);
  return saver.change(draft!, { status: "published" }, { revised: false });
}

describe("a proposal", () => {
  it("shows the difference and changes nothing", async () => {
    const before = await everything();
    const proposal = await post("sample-post", {
      title: "Better", tags: ["edge"], noindex: true, replacements: [{ find: "their own computer", replaceWith: "a laptop" }],
    });
    expect(proposal).toMatchObject({
      post: "en/sample-post",
      expires: minutesLater(60).toISOString(),
      difference: {
        title: { from: "Sample post", to: "Better" }, tags: { from: ["edge", "laravel"], to: ["edge"] }, noindex: { from: false, to: true },
      },
      revisedDate: "moves to when this is applied",
      shareImage: "is drawn again",
    });
    expect(proposal.publishDate).toMatch(/^stays 2026-01-02/);
    expect(Object.keys(proposal.difference).sort()).toEqual(["markdown", "noindex", "tags", "title"]);
    expect(proposal.difference.markdown).toContain("-This post is here for people who run the site on their own computer.");
    expect(proposal.difference.markdown).toContain("+This post is here for people who run the site on a laptop.");
    expect(proposal.difference.markdown).not.toContain("No newline");
    expect(await everything()).toBe(before);
    expect(draw).not.toHaveBeenCalled();
    expect(clearPages).not.toHaveBeenCalled();
  });

  it("does what it showed when it is applied", async () => {
    const { proposal } = await post("sample-post", { title: "Better" });
    time = minutesLater(59);
    expect(await proposals.apply(proposal)).toMatchObject({ kind: "post", post: { revision: 2, revisedAt: time.toISOString(), shareImage: "done", pageCache: "done" } });
    expect(await row("sample-post")).toMatchObject({ title: "Better" });
  });

  it("says when the revised date stays", async () => {
    expect((await post("sample-post", { title: "Sample  post" }, typo)).revisedDate).toBe("none");
    expect((await post("sample-post", { featured: true })).revisedDate).toBe("none");
    await proposals.apply((await post("sample-post", { title: "Better" })).proposal);
    time = minutesLater(5);
    expect((await post("sample-post", { title: "Best" }, typo)).revisedDate).toBe(`stays ${START.toISOString()}`);
  });

  it("publishes, takes back to draft, and publishes with the first date", async () => {
    const first = await post("sample-draft", { status: "published" });
    expect(first).toMatchObject({ difference: { status: { from: "draft", to: "published" } }, publishDate: "is set when this is applied", revisedDate: "none" });
    await proposals.apply(first.proposal);
    expect(await row("sample-draft")).toMatchObject({ status: "published", published_at: START.toISOString() });
    time = minutesLater(10);
    await proposals.apply((await post("sample-draft", { status: "draft" })).proposal);
    expect(await row("sample-draft")).toMatchObject({ status: "draft" });
    expect((await post("sample-draft", { status: "published" })).publishDate).toBe(`stays ${START.toISOString()}`);
  });

  it("names the featured posts that come on the home page and drop off it", async () => {
    await published("older", { featured: true, at: minutesLater(1) });
    await published("newer", { featured: true, at: minutesLater(2) });
    await published("turkish", { featured: true, locale: "tr", at: minutesLater(3) });
    const { proposal, featuredOnHomePage } = await post("sample-draft", { status: "published", featured: true });
    expect(featuredOnHomePage).toEqual({ comesOn: ["en/sample-draft"], dropsOff: ["en/older"] });
    await proposals.apply(proposal);
    expect((await post("newer", { featured: false })).featuredOnHomePage).toEqual({ comesOn: ["en/older"], dropsOff: ["en/newer"] });
    expect(await post("sample-post", { featured: true })).not.toHaveProperty("featuredOnHomePage");
    expect(await post("newer", { title: "New" })).not.toHaveProperty("featuredOnHomePage");
  });

  it("links and unlinks published posts", async () => {
    await published("alone");
    await published("yalniz", { locale: "tr" });
    const link = await post("alone", { counterpart: "yalniz" });
    expect(link.difference).toEqual({ counterpart: { from: null, to: "tr/yalniz" } });
    await proposals.apply(link.proposal);
    expect((await row("alone"))!.translation_key).toBe((await row("yalniz"))!.translation_key);
    expect((await row("alone"))!.translation_key).not.toBeNull();
    expect((await post("alone", { counterpart: null })).difference).toEqual({ counterpart: { from: "tr/yalniz", to: null } });
    await expect(post("alone", { counterpart: "ornek-yazi" })).rejects.toThrow("is also on en/sample-post");
  });
});

describe("refused when proposed", () => {
  it("is what could not be saved, and what needs no proposal", async () => {
    await expect(post("sample-draft", { title: "X" })).rejects.toThrow("is a draft");
    await expect(post("sample-post", {})).rejects.toThrow("changes nothing");
    await expect(post("sample-post", { slug: "other" })).rejects.toThrow("its address can't change");
    await expect(post("sample-post", { tags: ["nope"] })).rejects.toThrow('tag "nope" does not exist');
    await expect(proposals.post({ locale: "en", slug: "sample-post", revision: 7 }, { title: "X" }, typo)).rejects.toThrow("changed in the meantime");
    await expect(proposals.tag("nope", { tr: "X" })).rejects.toThrow("no tag nope");
    await expect(proposals.tag("edge", { tr: " " })).rejects.toThrow("a name in both languages");
    await expect(proposals.tag("edge", { tr: "Edge" })).rejects.toThrow("changes nothing");
    expect(await db.prepare("SELECT count(*) AS n FROM proposals").first("n")).toBe(0);
  });
});

describe("refused when applied", () => {
  it("is a proposal after one hour", async () => {
    const { proposal } = await post("sample-post", { title: "Late" });
    time = minutesLater(60);
    const before = await everything();
    await expect(proposals.apply(proposal)).rejects.toThrow("more than an hour old");
    expect(await everything()).toBe(before);
  });

  it("is a proposal the second time, also at the same moment", async () => {
    const { proposal } = await post("sample-post", { title: "Once" });
    const results = await Promise.allSettled([proposals.apply(proposal), proposals.apply(proposal)]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(proposals.apply(proposal)).rejects.toThrow("already applied");
    expect(await row("sample-post")).toMatchObject({ revision: 2 });
  });

  it("is a proposal for something that changed", async () => {
    const [mine, theirs] = [await post("sample-post", { title: "Mine" }), await post("sample-post", { title: "Theirs" })];
    await proposals.apply(theirs.proposal);
    await expect(proposals.apply(mine.proposal)).rejects.toThrow("changed in the meantime");
    expect(await row("sample-post")).toMatchObject({ title: "Theirs", revision: 2 });

    const [first, second] = [await proposals.tag("edge", { tr: "Kenar" }), await proposals.tag("edge", { tr: "Uç" })];
    await proposals.apply(second.proposal);
    await expect(proposals.apply(first.proposal)).rejects.toThrow("changed in the meantime");
    expect(await db.prepare("SELECT label_tr FROM tags WHERE slug = 'edge'").first("label_tr")).toBe("Uç");
  });

  it("is a link to a counterpart that changed", async () => {
    await published("alone");
    const other = await published("yalniz", { locale: "tr" });
    const { proposal } = await post("alone", { counterpart: "yalniz" });
    await saver.change(other, { title: "Changed" }, { revised: false });
    await expect(proposals.apply(proposal)).rejects.toThrow("or its counterpart was changed");
    expect(await row("alone")).toMatchObject({ translation_key: null });
  });

  it("is one that was never made", async () => {
    await expect(proposals.apply("nope")).rejects.toThrow("no such proposal");
  });
});

describe("renaming a tag", () => {
  it("draws the share images that show it again", async () => {
    await db.prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES ('third', 'Third', 'Third')").all();
    const hidden = await published("hidden-tag");
    await saver.change(hidden, { tags: ["laravel", "third", "edge"] }, { revised: false });
    const own = await published("own-image");
    await saver.change(own, { tags: ["edge"], image: "/own.png" }, { revised: false });
    const [draft] = await saver.createDrafts([{ locale: "en", draft: { slug: "unseen", title: "T", description: "D", markdown: "M", tags: ["edge"] } }]);
    vi.clearAllMocks();

    const proposal = await proposals.tag("edge", { en: " The edge " });
    expect(proposal.difference).toEqual({ en: { from: "Edge", to: "The edge" } });
    expect(proposal.publishedPostsWithIt).toEqual(["en/hidden-tag", "en/own-image", "en/sample-post", "tr/ornek-yazi"]);
    const applied = await proposals.apply(proposal.proposal);
    expect(applied).toMatchObject({ kind: "tag", tag: "edge", shareImages: { failed: [] }, pageCache: "done" });
    expect(put.mock.calls.map(([key]) => key).sort()).toEqual(["en/blog/sample-post/og.png", "tr/blog/ornek-yazi/og.png"]);
    expect(draw).toHaveBeenCalledWith(expect.objectContaining({ locale: "en", tags: ["The edge", "Laravel"] }));
    expect(clearPages).toHaveBeenCalledOnce();
    expect(draft!.revision).toBe(1);
  });

  it("stands when a share image fails, and says which one", async () => {
    draw.mockRejectedValueOnce(new Error("no"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const applied = await proposals.apply((await proposals.tag("edge", { tr: "Uç" })).proposal);
    expect(applied).toMatchObject({ shareImages: { drawn: [expect.any(String)], failed: [expect.any(String)] } });
    expect(await db.prepare("SELECT label_tr FROM tags WHERE slug = 'edge'").first("label_tr")).toBe("Uç");
  });
});

describe("previous copies", () => {
  it("are listed newest first, with what changed after each", async () => {
    await proposals.apply((await post("sample-post", { title: "Second" })).proposal);
    await proposals.apply((await post("sample-post", { status: "draft", featured: true })).proposal);
    expect(await proposals.copiesOfPost({ locale: "en", slug: "sample-post" })).toMatchObject([
      { title: "Second", status: "published", thenChanged: ["featured", "status"], keptAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) },
      { title: "Sample post", status: "published", thenChanged: ["title", "revisedAt"] },
    ]);
  });

  it("can be returned to, without changing if the post is published or linked", async () => {
    const { content_md, translation_key } = (await row("sample-post"))!;
    await proposals.apply((await post("sample-post", { title: "Second", markdown: "New", tags: [] })).proposal);
    await proposals.apply((await post("sample-post", { status: "draft", counterpart: null })).proposal);
    const oldest = (await proposals.copiesOfPost({ locale: "en", slug: "sample-post" })).at(-1)!;
    const back = await proposals.returnTo(oldest.copy, rewrite);
    expect(back.difference).toMatchObject({ title: { from: "Second", to: "Sample post" }, tags: { from: [], to: ["edge", "laravel"] } });
    expect(await row("sample-post")).toMatchObject({ title: "Second" });
    await proposals.apply(back.proposal);
    expect(translation_key).not.toBeNull();
    expect(await row("sample-post")).toMatchObject({ title: "Sample post", content_md, status: "draft", translation_key: null });
    await expect(proposals.returnTo(oldest.copy, rewrite)).rejects.toThrow("changes nothing");
  });

  it("of a tag can be returned to", async () => {
    await proposals.apply((await proposals.tag("edge", { tr: "Uç" })).proposal);
    const [copy] = await proposals.copiesOfTag("edge");
    expect(copy).toMatchObject({ tr: "Edge", en: "Edge", thenChanged: ["tr"] });
    await proposals.apply((await proposals.returnTo(copy!.copy, typo)).proposal);
    expect(await db.prepare("SELECT label_tr FROM tags WHERE slug = 'edge'").first("label_tr")).toBe("Edge");
    await expect(proposals.returnTo(999, typo)).rejects.toThrow("no previous copy 999");
  });
});
