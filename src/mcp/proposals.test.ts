import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "~/i18n";
import { createPictures, type Pictures } from "~/lib/pictures";
import { createPostSaver, type PostSaver, type SavedPost } from "~/lib/save-post";
import { addTag } from "~/lib/save-tag";
import { createStore } from "~/lib/store";
import { sampleDatabase } from "~/lib/test-database";
import { fakeBucket, fakeImages, FILES } from "~/lib/test-pictures";
import { getPost } from "./content.ts";
import { createDeleting } from "./deleting.ts";
import { createProposals } from "./proposals.ts";

const START = new Date("2026-06-01T10:00:00.000Z");
const minutesLater = (minutes: number) => new Date(START.valueOf() + minutes * 60_000);
const typo = { typo: true };
const rewrite = { typo: false };

let db: D1Database;
let time: Date;
let saver: PostSaver;
let proposals: ReturnType<typeof createProposals>;
let deleting: ReturnType<typeof createDeleting>;
let pictures: Pictures;
let stored: ReturnType<typeof fakeBucket>;
const draw = vi.fn(async (_: unknown) => new Uint8Array([1]));
const put = vi.fn();
const remove = vi.fn(async (_: unknown) => {});
const clearPages = vi.fn(async () => {});

beforeEach(async () => {
  vi.clearAllMocks();
  db = await sampleDatabase();
  time = START;
  const now = () => time;
  saver = createPostSaver({ db, images: { put, delete: remove }, render: async (markdown) => ({ html: `<p>${markdown}</p>`, rawHtml: [] }), draw, clearPages, now });
  stored = fakeBucket();
  pictures = createPictures({ db, bucket: stored.bucket, images: fakeImages({ width: 10, height: 10 }).images });
  proposals = createProposals(db, async () => saver, { pictures, fetchElsewhere: async () => new Response() }, now);
  deleting = createDeleting(db, async () => saver, pictures);
});

const row = (slug: string) => db.prepare("SELECT * FROM posts WHERE slug = ?").bind(slug).first<Record<string, unknown>>();
const everything = async () =>
  JSON.stringify(await Promise.all(["posts", "post_tags", "tags", "pages", "topics", "topic_texts", "previous_copies", "deleted_content"].map(async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results)));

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

  it("shows what readers last saw next to a post that was published before", async () => {
    expect(await post("sample-draft", { status: "published" })).not.toHaveProperty("sinceLastPublished");
    await proposals.apply((await post("sample-post", { title: "Seen last" })).proposal);
    await proposals.apply((await post("sample-post", { status: "draft" })).proposal);
    expect((await post("sample-post", { status: "published" })).sinceLastPublished).toEqual({});

    const { id } = (await row("sample-post"))!;
    const edit = async (change: Parameters<PostSaver["change"]>[1]) =>
      saver.change({ id: id as number, revision: (await row("sample-post"))!.revision as number }, change, { revised: true });
    await edit({ title: "First idea" });
    await edit({ title: "Better", markdown: "New words", translationKey: null });
    const { difference, sinceLastPublished } = await post("sample-post", { status: "published" });
    expect(difference).toEqual({ status: { from: "draft", to: "published" } });
    expect(sinceLastPublished).toEqual({
      title: { from: "Seen last", to: "Better" },
      markdown: expect.stringContaining("+New words"),
      counterpart: { from: "tr/ornek-yazi", to: null },
    });
    await db.prepare("DELETE FROM previous_copies").all();
    expect((await post("sample-post", { status: "published" })).sinceLastPublished).toContain("no copy");
  });

  it("names the counterpart that readers last saw, also when that post was unlinked since", async () => {
    await proposals.apply((await post("sample-post", { status: "draft" })).proposal);
    await proposals.apply((await post("ornek-yazi", { counterpart: null }, rewrite, "tr")).proposal);
    await proposals.apply((await post("ornek-yazi", { title: "Yeni" }, rewrite, "tr")).proposal);
    expect((await post("sample-post", { status: "published" })).sinceLastPublished).toEqual({ counterpart: { from: "tr/ornek-yazi", to: null } });
  });

  it("names the counterpart that readers last saw, also when that post was deleted since", async () => {
    await proposals.apply((await post("sample-post", { status: "draft" })).proposal);
    await proposals.apply((await post("ornek-yazi", { status: "draft" }, rewrite, "tr")).proposal);
    const { id, revision } = (await row("ornek-yazi")) as { id: number; revision: number };
    await saver.deleteDraft({ id, revision }, []);
    expect((await post("sample-post", { status: "published" })).sinceLastPublished).toEqual({ counterpart: { from: "tr/ornek-yazi", to: null } });
  });

  it("publishes only what the preview shows, and can link the counterpart at the same time", async () => {
    await expect(post("sample-draft", { status: "published", title: "Unseen", tags: ["edge"] })).rejects.toThrow("new title, tags. Use edit_draft first");
    await published("yalniz", { locale: "tr" });
    expect(await post("sample-draft", { status: "published", counterpart: "yalniz" })).toMatchObject({
      difference: { counterpart: { from: null, to: "tr/yalniz" } },
      readersGet: { counterpart: { address: "tr/yalniz", status: "published" } },
      checks: { warnings: [{ post: "en/sample-draft", problem: expect.stringContaining("no tags") }], notChecked: [] },
    });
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

describe("changing a page", () => {
  const texts = async (slug: string) =>
    Object.fromEntries(
      (await db.prepare("SELECT locale, body FROM pages WHERE slug = ?").bind(slug).all<{ locale: string; body: string }>()).results
        .map(({ locale, body }) => [locale, JSON.parse(body)]),
    );
  const item = (html: string) => ({ path: "projects.items.1", value: { html } });

  it("shows the difference, changes nothing, and then does it", async () => {
    const before = await everything();
    const proposal = await proposals.page("cv", { tr: [item("Yeni")], en: [item("New"), { path: "projects.lede", value: "Better" }] });
    expect(proposal.page).toBe("cv");
    expect(proposal.difference.tr).toContain('+        "html": "Yeni"');
    expect(proposal.difference.en).toMatch(/-.*"lede": "This text is a sample\."[^]*\+.*"lede": "Better"/);
    expect(await everything()).toBe(before);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "page", page: "cv", pageCache: "done" });
    const now = await texts("cv");
    expect(now.tr.projects.items).toHaveLength(2);
    expect(now.en.projects).toMatchObject({ lede: "Better", items: [{}, { html: "New" }] });
    await expect(proposals.apply(proposal.proposal)).rejects.toThrow("already applied");
  });

  it("can be in one language when the fields stay", async () => {
    const { difference } = await proposals.page("home", { en: [{ path: "nowBody", value: "Today" }] });
    expect(Object.keys(difference)).toEqual(["en"]);
  });

  it("is refused with other fields than the sample", async () => {
    const page = (path: string, value: unknown, slug: Parameters<typeof proposals.page>[0] = "about") =>
      proposals.page(slug, { tr: [{ path, value }], en: [{ path, value }] });
    await expect(page("contact", { h: "X", bodyHtml: "X" })).rejects.toThrow("tr.contact.colophonHtml is missing, en.contact.colophonHtml is missing");
    await expect(page("contact", { h: "X", bodyHtml: "X", colophonHtml: "X", more: "X" })).rejects.toThrow("tr.contact.more is not a known field");
    await expect(page("heading", " ")).rejects.toThrow("tr.heading should be a text");
    await expect(page("heading", ["X"])).rejects.toThrow("tr.heading should be a text");
    await expect(page("sections", "X")).rejects.toThrow("tr.sections should be a list");
    await expect(page("sections.1", { h: "X", ps: "X" })).rejects.toThrow("tr.sections.1.ps should be a list");
    await expect(page("stack.0", ["X"], "home")).rejects.toThrow("tr.stack.0 should have 2 items");
    for (const path of ["nope", "sections.5", "sections.x", "sections.0.h.x", "", "__proto__.x", "sections.length"]) {
      await expect(page(path, "X"), path).rejects.toThrow("There is nothing at");
    }
    await expect(page("heading", "X").then(() => proposals.page("about", {}))).rejects.toThrow("changes nothing");
  });

  it("is refused when the languages would no longer match", async () => {
    await expect(proposals.page("cv", { tr: [item("Yeni")] })).rejects.toThrow("projects.items has 2 items in Turkish and 1 in English");
  });

  it("is refused when either language changed since", async () => {
    const { proposal } = await proposals.page("home", { en: [{ path: "nowBody", value: "Mine" }] });
    await proposals.apply((await proposals.page("home", { tr: [{ path: "nowBody", value: "Başka" }] })).proposal);
    await expect(proposals.apply(proposal)).rejects.toThrow("The page home was changed in the meantime");
    expect((await texts("home")).en.nowBody).toBe("This text is a sample.");
  });

  it("keeps a previous copy of both languages to return to", async () => {
    const before = await texts("cv");
    await proposals.apply((await proposals.page("cv", { tr: [item("Yeni")], en: [item("New")] })).proposal);
    const [copy] = await proposals.copiesOfPage("cv");
    expect(copy!.thenChanged).toEqual(["tr.projects.items", "en.projects.items"]);
    await proposals.apply((await proposals.returnTo(copy!.copy, rewrite)).proposal);
    expect(await texts("cv")).toEqual(before);
  });
});

describe("changing a topic", () => {
  it("shows which posts come in and drop out, and then does it", async () => {
    await published("only-laravel");
    await saver.change({ id: (await row("only-laravel"))!.id as number, revision: 2 }, { tags: ["laravel"] }, { revised: false });
    const before = await everything();
    const proposal = await proposals.topic("sample-topic", { matchAll: ["laravel"], matchAny: [], en: { title: " Laravel " } });
    expect(proposal).toMatchObject({
      topic: "sample-topic",
      difference: { matchAll: { from: ["edge"], to: ["laravel"] }, "en.title": { from: "Sample topic", to: "Laravel" } },
      publishedPosts: { count: 2, comeIn: ["en/only-laravel"], dropOut: ["tr/ornek-yazi"] },
    });
    expect(await everything()).toBe(before);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "topic", topic: "sample-topic", pageCache: "done" });
    expect((await proposals.topic("sample-topic", { matchAll: ["performans"] })).publishedPosts).toEqual({
      count: 1, comeIn: ["tr/ornek-yazi"], dropOut: ["en/only-laravel", "en/sample-post"],
    });
  });

  it("is refused with a tag that does not exist, no tags, or an empty text", async () => {
    const topic = (change: Parameters<typeof proposals.topic>[1]) => proposals.topic("sample-topic", change);
    await expect(topic({ matchAny: ["nope"] })).rejects.toThrow('tag "nope" does not exist');
    await expect(topic({ matchAll: [], matchAny: [] })).rejects.toThrow("at least one tag");
    await expect(topic({ matchAny: ["edge"] })).rejects.toThrow("there twice");
    await expect(topic({ tr: { intro: " " } })).rejects.toThrow("tr.intro is empty");
    await expect(topic({})).rejects.toThrow("changes nothing");
    await expect(proposals.topic("nope", {})).rejects.toThrow("no topic nope");
  });

  it("is refused when it changed since, and can be returned", async () => {
    const mine = await proposals.topic("sample-topic", { tr: { title: "Benim" } });
    await proposals.apply((await proposals.topic("sample-topic", { matchAny: [], tr: { intro: "Başka" } })).proposal);
    await expect(proposals.apply(mine.proposal)).rejects.toThrow("The topic sample-topic was changed in the meantime");
    const [copy] = await proposals.copiesOfTopic("sample-topic");
    expect(copy!.thenChanged).toEqual(["matchAny", "tr.intro"]);
    const back = await proposals.returnTo(copy!.copy, rewrite);
    expect(back.difference).toMatchObject({ matchAny: { from: [], to: ["laravel", "performans"] } });
    await proposals.apply(back.proposal);
    expect(await proposals.copiesOfTopic("sample-topic")).toHaveLength(2);
  });
});

describe("adding and ordering topics", () => {
  const text = (title: string) => ({ title, description: "About it", intro: "Read on" });
  const topic = (slug: string) => ({ slug, matchAll: ["laravel"], matchAny: [], tr: text("Yeni"), en: text(" New ") });
  const order = async () =>
    (await db.prepare("SELECT slug FROM topics ORDER BY position").all<{ slug: string }>()).results.map(({ slug }) => slug);
  const add = async (slug: string) => proposals.apply((await proposals.newTopic(topic(slug))).proposal);

  it("adds a topic after the others", async () => {
    const before = await everything();
    const proposal = await proposals.newTopic(topic("second"));
    expect(proposal).toMatchObject({ newTopic: { slug: "second", en: { title: "New" } }, publishedPosts: ["en/sample-post"] });
    expect(await everything()).toBe(before);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "topic", topic: "second", pageCache: "done" });
    expect(await order()).toEqual(["sample-topic", "second"]);
    expect((await createStore(db).topics("en"))[1]).toEqual({ slug: "second", matchAll: ["laravel"], matchAny: [], ...text("New") });
  });

  it("refuses a topic with mistakes, or one that is already there", async () => {
    await expect(proposals.newTopic(topic("Not good"))).rejects.toThrow("a-z, 0-9");
    await expect(proposals.newTopic(topic("sample-topic"))).rejects.toThrow("already a topic sample-topic");
    await expect(proposals.newTopic({ ...topic("x"), matchAll: ["nope"] })).rejects.toThrow('tag "nope" does not exist');
    await expect(proposals.newTopic({ ...topic("x"), matchAll: [] })).rejects.toThrow("at least one tag");
    await expect(proposals.newTopic({ ...topic("x"), tr: text(" ") })).rejects.toThrow("tr.title is empty");
    const twice = [await proposals.newTopic(topic("second")), await proposals.newTopic(topic("second"))];
    await proposals.apply(twice[0]!.proposal);
    await expect(proposals.apply(twice[1]!.proposal)).rejects.toThrow("already a topic second");
  });

  it("puts topics in another order, and returns to an earlier one", async () => {
    await add("second");
    const proposal = await proposals.topicOrder(["second", "sample-topic"]);
    expect(proposal.difference).toEqual({ topicOrder: { from: ["sample-topic", "second"], to: ["second", "sample-topic"] } });
    expect(await order()).toEqual(["sample-topic", "second"]);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "topic order", order: ["second", "sample-topic"], pageCache: "done" });
    expect(await order()).toEqual(["second", "sample-topic"]);

    await add("third");
    const [copy] = await proposals.copiesOfOrder();
    expect(copy).toMatchObject({ order: ["sample-topic", "second"], thenChanged: ["order"] });
    await proposals.apply((await proposals.returnTo(copy!.copy, rewrite)).proposal);
    expect(await order()).toEqual(["sample-topic", "second", "third"]);
  });

  it("refuses an order that leaves one out, has one twice, or is made from an old one", async () => {
    await add("second");
    await expect(proposals.topicOrder(["second"])).rejects.toThrow("every topic once: sample-topic, second");
    await expect(proposals.topicOrder(["second", "second"])).rejects.toThrow("every topic once");
    await expect(proposals.topicOrder(["sample-topic", "second"])).rejects.toThrow("already in this order");
    const old = await proposals.topicOrder(["second", "sample-topic"]);
    await add("third");
    await expect(proposals.apply(old.proposal)).rejects.toThrow("The topic order was changed in the meantime");
    expect(await order()).toEqual(["sample-topic", "second", "third"]);
  });
});

describe("a refresh", () => {
  const html = async () => (await db.prepare("SELECT content_html FROM posts ORDER BY id").all<{ content_html: string }>()).results;
  const apart = async () => JSON.stringify(JSON.parse(await everything()), (key, value) => (key === "content_html" ? undefined : value));
  const count = async () => (await db.prepare("SELECT count(*) AS n FROM posts").first<number>("n"))!;

  it("says what it covers, then makes HTML and images again and nothing else", async () => {
    await db.prepare("UPDATE posts SET content_html = 'old'").run();
    const [before, all] = [await apart(), await everything()];
    const proposal = await proposals.refresh();
    const drawn = await db.prepare("SELECT count(*) AS n FROM posts WHERE status = 'published' AND image IS NULL").first<number>("n");
    expect(proposal).toMatchObject({ posts: await count(), shareImages: drawn });
    expect(await everything()).toBe(all);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "refresh", refreshed: await count(), failed: [], left: 0, pageCache: "done" });
    expect((await html()).every(({ content_html }) => content_html.startsWith("<p>"))).toBe(true);
    expect(put).toHaveBeenCalledTimes(drawn!);
    expect(await apart()).toBe(before);
    await expect(proposals.apply(proposal.proposal)).rejects.toThrow("already applied");
  });

  it("stops before the request runs out of time, and goes on in the next call", async () => {
    const { proposal, posts } = await proposals.refresh();
    const refresh = vi.spyOn(saver, "refresh").mockImplementation(async (id) => {
      time = new Date(time.valueOf() + 15_000);
      return { address: `en/${id}`, outcome: "done" };
    });
    expect(await proposals.apply(proposal)).toMatchObject({ refreshed: 1, left: posts - 1, next: expect.any(String) });
    for (let left = posts - 1; left > 0; left--) await proposals.apply(proposal);
    expect(new Set(refresh.mock.calls.map(([id]) => id)).size).toBe(posts);
    expect(refresh).toHaveBeenCalledTimes(posts);
    await expect(proposals.apply(proposal)).rejects.toThrow("already applied");
  });

  it("keeps a post that failed for the next call, and does the others", async () => {
    const { proposal, posts } = await proposals.refresh();
    draw.mockRejectedValueOnce(new Error("no"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const first = await proposals.apply(proposal);
    expect(first).toMatchObject({ refreshed: posts - 1, left: 1, failed: [expect.stringMatching(/^(tr|en)\//)] });
    expect(await proposals.apply(proposal)).toMatchObject({ refreshed: 1, left: 0, failed: [] });
  });

  it("goes on after a call that was cut off", async () => {
    const { proposal, posts } = await proposals.refresh();
    const real = saver.refresh;
    let calls = 0;
    const cut = vi.spyOn(saver, "refresh").mockImplementation(async (id) => {
      if (++calls === 2) throw new Error("cut off");
      return real(id);
    });
    await expect(proposals.apply(proposal)).rejects.toThrow("cut off");
    cut.mockRestore();
    expect(await proposals.apply(proposal)).toMatchObject({ refreshed: posts - 1, left: 0 });
  });

  it("leaves a post alone that is saved at the same time", async () => {
    const { id, revision } = (await row("sample-post")) as { id: number; revision: number };
    const slow = createPostSaver({
      db, images: { put, delete: remove }, draw, clearPages,
      render: async () => {
        await saver.change({ id, revision }, { title: "Better" }, { revised: false });
        return { html: "stale", rawHtml: [] };
      },
    });
    await slow.refresh(id);
    expect((await row("sample-post"))!.content_html).not.toBe("stale");
    expect(draw).toHaveBeenCalledTimes(1);
  });
});

describe("deleting and bringing back a draft", () => {
  const draftOf = async (slug: string, { locale = "en" as Locale, translationKey = null as string | null } = {}) =>
    (await saver.createDrafts([{ locale, draft: { slug, title: `About ${slug}`, description: "D", markdown: "M", tags: ["laravel", "edge"], translationKey } }]))[0]!;
  const propose = (slug: string, locale: Locale = "en") => proposals.deletion({ post: { locale, slug } });
  const deleted = async (slug: string, locale: Locale = "en") => {
    const applied = await proposals.apply((await propose(slug, locale)).proposal);
    if (applied.kind !== "deleted post") throw new Error("Not a deletion");
    return applied;
  };
  const taken = async (slug: string) => proposals.apply((await post(slug, { status: "draft" })).proposal);

  it("changes nothing until it is applied, and nothing at all when the draft changed since", async () => {
    const draft = await draftOf("mine");
    const before = await everything();
    const { proposal } = await propose("mine");
    expect(await everything()).toBe(before);
    await saver.change(draft, { title: "Changed" }, { revised: false });
    const changed = await everything();
    await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    expect(await everything()).toBe(changed);
  });

  it("is refused when the draft was published since", async () => {
    const draft = await draftOf("mine");
    const { proposal } = await propose("mine");
    await saver.change(draft, { status: "published" }, { revised: false });
    await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    expect(await row("mine")).toMatchObject({ status: "published" });
  });

  it("removes the share image and clears the cache for a post that readers saw", async () => {
    await published("seen");
    await taken("seen");
    vi.clearAllMocks();
    expect(await deleted("seen")).toMatchObject({ shareImage: "done", pageCache: "done" });
    expect(remove.mock.calls).toEqual([["en/blog/seen/og.png"]]);
    expect(clearPages).toHaveBeenCalledOnce();
  });

  it("stands when the share image can't be removed, and says so", async () => {
    await published("seen");
    await taken("seen");
    remove.mockRejectedValueOnce(new Error("no"));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect(await deleted("seen")).toMatchObject({ shareImage: "failed", pageCache: "done", next: expect.stringContaining("delete it again") });
    expect(await row("seen")).toBeNull();
  });

  it("gives back the id, tags, every date and older copies, with a higher revision", async () => {
    await published("seen");
    time = minutesLater(5);
    await proposals.apply((await post("seen", { title: "Better", tags: ["laravel", "edge"] })).proposal);
    await taken("seen");
    await db.prepare("UPDATE posts SET created_at = '2020-01-01 00:00:00' WHERE slug = 'seen'").all();
    const before = (await row("seen"))!;
    const old = await propose("seen");
    const edit = await post("seen", { status: "published" });
    const { copy } = await deleted("seen");
    await expect(proposals.apply(edit.proposal)).rejects.toThrow("no such post");
    await expect(proposals.returnTo(copy, rewrite)).rejects.toThrow(/deleted.*bring_back/);

    await deleting.bringBack(copy);
    const { updated_at: _, ...kept } = before;
    expect(await row("seen")).toMatchObject({ ...kept, revision: (before.revision as number) + 1 });
    expect(before).toMatchObject({ first_published_at: START.toISOString(), revised_at: minutesLater(5).toISOString() });
    expect((await getPost(db, "en", "seen"))!.tags).toEqual(["laravel", "edge"]);
    for (const { proposal } of [old, edit]) await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    const copies = await proposals.copiesOfPost({ locale: "en", slug: "seen" });
    expect(copies).toMatchObject(["Better", "Better", "seen", "seen"].map((title) => ({ title })));
  });

  it("leaves the counterpart as it is, and is linked to it again", async () => {
    await draftOf("mine", { translationKey: "k" });
    await draftOf("benim", { locale: "tr", translationKey: "k" });
    const other = await row("benim");
    const { copy } = await deleted("mine");
    expect(await row("benim")).toEqual(other);
    expect(await deleting.bringBack(copy)).toMatchObject({ unlinked: false });
    expect(await row("mine")).toMatchObject({ translation_key: "k" });
  });

  it("comes back unlinked when the counterpart got another post", async () => {
    await draftOf("mine", { translationKey: "k" });
    await draftOf("benim", { locale: "tr", translationKey: "k" });
    const { copy } = await deleted("mine");
    await draftOf("replacement", { translationKey: "k" });
    expect(await deleting.bringBack(copy)).toMatchObject({ unlinked: true });
    expect(await row("mine")).toMatchObject({ translation_key: null });
    expect(await row("replacement")).toMatchObject({ translation_key: "k", revision: 1 });
  });

  it("comes back unlinked when the counterpart was linked elsewhere under another key", async () => {
    await draftOf("mine", { translationKey: "k" });
    const other = await draftOf("benim", { locale: "tr", translationKey: "k" });
    const { copy } = await deleted("mine");
    await saver.change(other, { translationKey: "k2" }, { revised: false });
    expect(await deleting.bringBack(copy)).toMatchObject({ unlinked: true });
    expect(await row("mine")).toMatchObject({ translation_key: null });
  });

  it("links both languages again when both were deleted", async () => {
    await draftOf("mine", { translationKey: "k" });
    await draftOf("benim", { locale: "tr", translationKey: "k" });
    const [first, second] = [await deleted("mine"), await deleted("benim", "tr")];
    expect(await deleting.bringBack(first.copy)).toMatchObject({ unlinked: false });
    expect(await deleting.bringBack(second.copy)).toMatchObject({ unlinked: false });
    expect((await getPost(db, "en", "mine"))!.counterpart).toMatchObject({ slug: "benim" });
  });

  it("leaves no change in the previous copies, because it says the same", async () => {
    await draftOf("mine");
    await deleting.bringBack((await deleted("mine")).copy);
    expect(await proposals.copiesOfPost({ locale: "en", slug: "mine" })).toMatchObject([{ thenChanged: [] }]);
  });

  it("tells an edit that was being saved that the draft is gone", async () => {
    await published("seen");
    await taken("seen");
    const { id, revision } = (await row("seen")) as unknown as { id: number; revision: number };
    const { proposal } = await propose("seen");
    const slow = createPostSaver({
      db, images: { put, delete: remove }, draw, clearPages,
      render: async () => {
        await proposals.apply(proposal);
        return { html: "", rawHtml: [] };
      },
    });
    await expect(slow.change({ id, revision }, { title: "X" }, { revised: false })).rejects.toThrow("changed in the meantime");
  });

  it("frees an address that readers never saw, and then needs a new one", async () => {
    await draftOf("mine");
    const { copy } = await deleted("mine");
    await draftOf("mine");
    await expect(deleting.bringBack(copy)).rejects.toThrow(/About mine.*en\/mine.*newSlug/);
    await expect(deleting.bringBack(copy, "Not good")).rejects.toThrow("a-z, 0-9");
    await expect(deleting.bringBack(copy, "sample-post")).rejects.toThrow("Sample post");
    expect(await deleting.bringBack(copy, "mine-again")).toMatchObject({ post: { slug: "mine-again", revision: 2 } });
    expect((await row("mine-again"))!.id).not.toBe((await row("mine"))!.id);
  });

  it("keeps an address that readers saw for the deleted post, in its language only", async () => {
    await published("seen");
    await taken("seen");
    const { copy } = await deleted("seen");
    const refused = new RegExp(`en/seen.*bring_back.*copy ${copy}`);
    await expect(draftOf("seen")).rejects.toThrow(refused);
    const other = await draftOf("other");
    await expect(saver.change(other, { slug: "seen" }, { revised: false })).rejects.toThrow(refused);
    await draftOf("seen", { locale: "tr" });
    const { copy: second } = await deleted("other");
    await expect(deleting.bringBack(second, "seen")).rejects.toThrow(refused);
    await expect(deleting.bringBack(copy, "elsewhere")).rejects.toThrow("its address can't change");
    await deleting.bringBack(copy);
    expect(await db.prepare("SELECT status FROM posts WHERE locale = 'en' AND slug = 'seen'").first("status")).toBe("draft");
  });

  it("can't bring a draft to an address that a later post showed", async () => {
    await draftOf("shared");
    const { copy: first } = await deleted("shared");
    await published("shared");
    await taken("shared");
    const { copy: second } = await deleted("shared");
    await expect(deleting.bringBack(first)).rejects.toThrow(`copy ${second}`);
  });

  it("refuses the address also when the post is deleted while another is being saved", async () => {
    await published("seen");
    await taken("seen");
    const { proposal } = await propose("seen");
    const slow = createPostSaver({
      db, images: { put, delete: remove }, draw, clearPages,
      render: async () => {
        await proposals.apply(proposal);
        return { html: "", rawHtml: [] };
      },
    });
    await expect(slow.createDrafts([{ locale: "en", draft: { slug: "seen", title: "T", description: "D", markdown: "M" } }])).rejects.toThrow("bring_back");
    expect(await row("seen")).toBeNull();
  });

  it("comes back once, also when asked twice at the same moment", async () => {
    await draftOf("mine");
    const { copy } = await deleted("mine");
    const results = await Promise.allSettled([deleting.bringBack(copy), deleting.bringBack(copy)]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await row("mine")).toMatchObject({ revision: 2 });
  });
});

describe("pictures", () => {
  const NOWHERE = "/pictures/00000000-0000-4000-8000-000000000000.webp";
  const store = async () => (await pictures.add(new Blob([FILES.JPEG]).stream(), { fileName: "a.jpg" })).address;
  const shows = (address: string) => `![What it says](${address}) <img src="${address}">`;
  const draftWith = async (slug: string, fields: { markdown?: string; image?: string }) =>
    (await saver.createDrafts([{ locale: "en", draft: { slug, title: slug, description: "D", markdown: "M", ...fields } }]))[0]!;
  const introOf = (introHtml: string) => proposals.page("about", { en: [{ path: "introHtml", value: introHtml }] });
  const propose = (picture: string) => proposals.deletion({ picture });
  const listed = async (address: string) => (await pictures.list()).find((picture) => picture.address === address);
  /** Runs once, just before the next batch, as when both happen at the same time. */
  const beforeBatch = (action: () => Promise<unknown>) => {
    const real = db.batch.bind(db);
    db.batch = (async (statements: D1PreparedStatement[]) => {
      db.batch = real;
      await action();
      return real(statements);
    }) as typeof db.batch;
  };

  describe("named in a save", () => {
    it("have to be there, in a new draft, an edit, a share image and a page", async () => {
      for (const address of [NOWHERE, "/pictures/made-up.png", `https://mert.gg${NOWHERE}`]) {
        const before = await everything();
        const reason = "no stored picture at";
        await expect(draftWith("new", { markdown: shows(address) }), address).rejects.toThrow(reason);
        await expect(draftWith("new", { image: address }), address).rejects.toThrow(reason);
        await expect(post("sample-post", { markdown: shows(address) }), address).rejects.toThrow(reason);
        await expect(introOf(`<img src='${address}'>`), address).rejects.toThrow(reason);
        expect(await everything(), address).toBe(before);
      }
      const address = await store();
      await draftWith("new", { markdown: shows(address), image: address });
      await proposals.apply((await introOf(shows(address))).proposal);
    });

    it("are found in a page however it writes them", async () => {
      for (const written of ["../../pictures/made-up.png", "\n/pictures/made-up.png", `https://mert.gg${NOWHERE}`]) {
        await expect(introOf(`<img alt="" src="${written}">`), written).rejects.toThrow("no stored picture at");
      }
      await expect(introOf(`One\n${NOWHERE}`)).rejects.toThrow("no stored picture at");
      await expect(introOf(`<img srcset="/x.png 1x, ${NOWHERE} 2x">`)).rejects.toThrow("no stored picture at");
      await introOf(`See ${await store()}.`);
    });

    it("on other sites are not ours to check", async () => {
      await draftWith("new", { markdown: shows(`https://example.com${NOWHERE}`), image: `https://example.com${NOWHERE}` });
      await proposals.apply((await introOf(shows(`https://example.com${NOWHERE}`))).proposal);
    });

    it("are checked again in the batch, and one that is being deleted is not there", async () => {
      stored.bucket.delete = async () => {
        throw new Error("no");
      };
      vi.spyOn(console, "error").mockImplementation(() => {});
      const draft = await draftWith("mine", {});
      const saves: Record<string, (address: string) => Promise<unknown>> = {
        create: (address) => draftWith("new", { markdown: shows(address) }),
        edit: (address) => saver.change(draft, { markdown: shows(address) }, { revised: false }),
      };
      for (const name of ["create", "edit"]) {
        const address = await store();
        const { proposal } = await propose(address);
        beforeBatch(() => proposals.apply(proposal));
        await expect(saves[name]!(address), name).rejects.toThrow("is being deleted");
        await expect(saves[name]!(address), name).rejects.toThrow("is being deleted");
      }
      const address = await store();
      const { proposal } = await introOf(shows(address));
      await proposals.apply((await propose(address)).proposal);
      await expect(proposals.apply(proposal)).rejects.toThrow("is being deleted");
      await expect(introOf(shows(address))).rejects.toThrow("is being deleted");
    });

    it("may be missing when the post or page named them before", async () => {
      const draft = await draftWith("mine", {});
      await db.prepare("UPDATE posts SET content_md = ?1, content_html = ?1 WHERE id = ?2").bind(shows(NOWHERE), draft.id).all();
      await saver.change(draft, { title: "Better" }, { revised: false });
      await db.prepare("UPDATE pages SET body = json_set(body, '$.introHtml', ?1) WHERE slug = 'about'").bind(shows(NOWHERE)).all();
      await proposals.apply((await proposals.page("about", { en: [{ path: "eyebrow", value: "/me" }] })).proposal);
    });

    it("may be missing in a return and when a draft is brought back, which name them", async () => {
      const address = await store();
      const draft = await draftWith("mine", { markdown: shows(address) });
      await saver.change(draft, { markdown: "Without" }, { revised: false });
      const { copy: lost } = (await proposals.apply((await proposals.deletion({ post: { locale: "en", slug: "mine" } })).proposal)) as { copy: number };
      await deleting.bringBack(lost);
      await proposals.apply((await introOf(shows(address))).proposal);
      await proposals.apply((await introOf("Without")).proposal);
      const [postCopy] = (await proposals.copiesOfPost({ locale: "en", slug: "mine" })).slice(-1);
      const [pageCopy] = await proposals.copiesOfPage("about");

      const early = await proposals.returnTo(postCopy!.copy, rewrite);
      expect(early).not.toHaveProperty("missingPictures");
      await proposals.apply((await propose(address)).proposal);
      expect(await proposals.apply(early.proposal)).toMatchObject({ post: { missingPictures: [address] } });
      const page = await proposals.returnTo(pageCopy!.copy, rewrite);
      expect(page).toMatchObject({ missingPictures: [address] });
      expect(await proposals.apply(page.proposal)).toMatchObject({ kind: "page", missingPictures: [address] });

      const { copy } = (await proposals.apply((await proposals.deletion({ post: { locale: "en", slug: "mine" } })).proposal)) as { copy: number };
      expect(await deleting.bringBack(copy)).toMatchObject({ post: { missingPictures: [address] } });
    });
  });

  describe("deleting one", () => {
    it("removes the file, the cached copies and the row, in that order", async () => {
      const address = await store();
      const { proposal } = await propose(address);
      expect([stored.files.size, await listed(address)]).toMatchObject([1, { address }]);
      const file = vi.spyOn(stored.bucket, "delete");
      clearPages.mockImplementationOnce(async () => {
        expect(stored.files.size).toBe(0);
        expect(await listed(address)).toMatchObject({ beingDeleted: true });
      });
      expect(await proposals.apply(proposal)).toEqual({ kind: "deleted picture", picture: address, file: "done", pageCache: "done", record: "done" });
      expect(file).toHaveBeenCalledOnce();
      expect(clearPages).toHaveBeenCalledOnce();
      expect(await listed(address)).toBeUndefined();
      await expect(proposals.apply(proposal)).rejects.toThrow("already applied");
      await expect(propose(address)).rejects.toThrow("no stored picture");
      expect(await deleting.list()).toEqual([]);
    });

    it("is refused while a post, a draft or a page uses it, also when that is since the proposal", async () => {
      const uses: Record<string, (address: string) => Promise<unknown>> = {
        "en/in-text \\(text\\)": (address) => draftWith("in-text", { markdown: shows(address) }),
        "en/as-image \\(share image\\)": (address) => draftWith("as-image", { image: address }),
        "en/readable \\(text\\)": async (address) =>
          saver.change(await draftWith("readable", { markdown: shows(address) }), { status: "published" }, { revised: false }),
        "en/no-slash \\(share image\\)": (address) => draftWith("no-slash", { image: address.slice(1) }),
        "en/roundabout \\(text\\)": (address) => draftWith("roundabout", { markdown: shows(address.replace("/pictures/", "/pictures/./")) }),
        "en/about \\(page\\)": async (address) => proposals.apply((await introOf(shows(address))).proposal),
      };
      for (const [where, use] of Object.entries(uses)) {
        const address = await store();
        const { proposal } = await propose(address);
        const early = await propose(address);
        await use(address);
        await expect(propose(address), where).rejects.toThrow(new RegExp(where));
        await expect(proposals.apply(proposal), where).rejects.toThrow(new RegExp(where));
        await expect(proposals.apply(early.proposal), where).rejects.toThrow(new RegExp(where));
        expect((await listed(address))!.beingDeleted, where).toBeUndefined();
      }
      expect(stored.files.size).toBe(Object.keys(uses).length);
    });

    it("names a step that failed, and goes on with the same proposal or a new one", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      for (const again of ["the same", "a new one"]) {
        const address = await store();
        const { proposal } = await propose(address);
        const next = async () => proposals.apply(again === "the same" ? proposal : (await propose(address)).proposal);
        vi.spyOn(stored.bucket, "delete").mockRejectedValueOnce(new Error("no"));
        clearPages.mockClear();
        expect(await proposals.apply(proposal), again).toMatchObject({ file: "failed", pageCache: "not started", record: "not started", next: expect.any(String) });
        expect([stored.files.size, clearPages.mock.calls.length], again).toEqual([1, 0]);
        clearPages.mockRejectedValueOnce(new Error("no"));
        expect(await next(), again).toMatchObject({ file: "done", pageCache: "failed", record: "not started", next: expect.any(String) });
        expect(await listed(address), again).toMatchObject({ beingDeleted: true });
        expect(await next(), again).toMatchObject({ file: "done", pageCache: "done", record: "done" });
        expect(await listed(address), again).toBeUndefined();
      }
    });

    it("is done when the last step was saved but reported an error", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const address = await store();
      const { proposal } = await propose(address);
      clearPages.mockImplementationOnce(async () => {
        const real = db.batch.bind(db);
        db.batch = (async (statements: D1PreparedStatement[]) => {
          db.batch = real;
          await real(statements);
          throw new Error("Network connection lost.");
        }) as typeof db.batch;
      });
      const applied = await proposals.apply(proposal);
      expect(applied).toMatchObject({ record: "done" });
      expect(applied).not.toHaveProperty("next");
    });

    it("goes on when the picture was named by a return after it began", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const address = await store();
      const draft = await draftWith("mine", { markdown: shows(address) });
      await saver.change(draft, { markdown: "Without" }, { revised: false });
      clearPages.mockRejectedValueOnce(new Error("no"));
      const { proposal } = await propose(address);
      await proposals.apply(proposal);
      const [copy] = await proposals.copiesOfPost({ locale: "en", slug: "mine" });
      expect(await deleting.list()).toEqual([]);
      await proposals.apply((await proposals.returnTo(copy!.copy, rewrite)).proposal);
      expect(await pictures.list({ unused: true })).toMatchObject([{ address, beingDeleted: true }]);
      expect(await proposals.apply(proposal)).toMatchObject({ record: "done" });
    });

    it("names deleted posts that use it, and what can't be undone", async () => {
      const address = await store();
      await draftWith("mine", { markdown: shows(address) });
      const { copy } = (await proposals.apply((await proposals.deletion({ post: { locale: "en", slug: "mine" } })).proposal)) as { copy: number };
      expect(await propose(address)).toMatchObject({
        deletes: { address, fileName: "a.jpg" },
        deletedPostsWithIt: [{ address: "en/mine", title: "mine", copy }],
        note: expect.stringMatching(/can't be brought back.*for a day.*rollback.*up to a week/),
      });
    });
  });
});

describe("deleting and bringing back a tag", () => {
  const tag = (slug: string) => db.prepare("SELECT * FROM tags WHERE slug = ?").bind(slug).first<{ id: number; revision: number; label_tr: string }>();
  const add = (slug: string, tr = "Yeni", en = "New") => addTag(db, { slug, tr, en });
  const propose = (slug: string) => proposals.deletion({ tag: slug });
  const deleted = async (slug: string) => {
    const applied = await proposals.apply((await propose(slug)).proposal);
    if (applied.kind !== "deleted tag") throw new Error("Not a deletion");
    return applied.copy;
  };
  const topicWith = (match: { matchAll?: string[]; matchAny?: string[] }) => proposals.topic("sample-topic", match);
  const draftWith = async (tags: string[], slug = "mine") =>
    (await saver.createDrafts([{ locale: "en", draft: { slug, title: "T", description: "D", markdown: "M", tags } }]))[0]!;

  it("changes nothing until it is applied, and then comes back at once with its id and a higher revision", async () => {
    await add("new");
    const { id } = (await tag("new"))!;
    const before = await everything();
    const proposal = await propose("new");
    expect(proposal).toMatchObject({ deletes: { tag: "new", tr: "Yeni", en: "New" } });
    expect(await everything()).toBe(before);
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "deleted tag", tag: "new", copy: expect.any(Number) });
    expect(await tag("new")).toBeNull();
    const [listed] = await deleting.list();
    expect(listed).toMatchObject({ kind: "tag", address: "new", title: { tr: "Yeni", en: "New" } });
    expect(await proposals.bringBack(listed!.copy)).toEqual({ kind: "tag", tag: { slug: "new", tr: "Yeni", en: "New" } });
    expect(await tag("new")).toMatchObject({ id, revision: 2, label_tr: "Yeni" });
    expect(await deleting.list()).toEqual([]);
    await expect(proposals.bringBack(listed!.copy)).rejects.toThrow("Nothing deleted has the copy");
  });

  it("is refused while a post, a draft or a topic uses it, and names them", async () => {
    await draftWith(["performans"]);
    await expect(propose("edge")).rejects.toThrow("en/sample-post, tr/ornek-yazi, the topic sample-topic");
    await expect(propose("performans")).rejects.toThrow("en/mine (draft), tr/ornek-yazi, the topic sample-topic");
    await expect(propose("nope")).rejects.toThrow("no tag nope");
  });

  it("stays when a draft or a topic began to use it after the proposal", async () => {
    await add("new");
    const first = await propose("new");
    const draft = await draftWith(["new"]);
    await expect(proposals.apply(first.proposal)).rejects.toThrow("en/mine (draft)");
    await saver.change(draft, { tags: [] }, { revised: false });
    const second = await propose("new");
    await proposals.apply((await topicWith({ matchAny: ["new"] })).proposal);
    await expect(proposals.apply(second.proposal)).rejects.toThrow("the topic sample-topic");
    expect(await tag("new")).toMatchObject({ revision: 1 });
    expect(await deleting.list()).toEqual([]);
  });

  it("is refused when it was renamed since, and a proposal from before it was deleted no longer fits", async () => {
    await add("new");
    const deletion = await propose("new");
    const rename = await proposals.tag("new", { tr: "Eski" });
    await proposals.apply((await proposals.tag("new", { tr: "Başka" })).proposal);
    await expect(proposals.apply(deletion.proposal)).rejects.toThrow("changed in the meantime");
    await proposals.bringBack(await deleted("new"));
    for (const { proposal } of [deletion, rename]) await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    expect(await tag("new")).toMatchObject({ label_tr: "Başka", revision: 3 });
  });

  it("does not come back to a taken address, and says what is there", async () => {
    await add("new");
    const copy = await deleted("new");
    await add("new", "Başka", "Other");
    await expect(proposals.bringBack(copy)).rejects.toThrow(/tag new.*Başka.*Other/);
    await expect(proposals.bringBack(copy, "elsewhere")).rejects.toThrow("Only a draft");
    await deleted("new");
    await proposals.bringBack(copy);
    expect(await tag("new")).toMatchObject({ label_tr: "Yeni" });
  });

  it("returns to a previous copy by its id, not by its address", async () => {
    await add("new");
    await proposals.apply((await proposals.tag("new", { tr: "İkinci" })).proposal);
    const [old] = await proposals.copiesOfTag("new");
    const copy = await deleted("new");
    await add("new", "Başka", "Other");
    await expect(proposals.returnTo(old!.copy, typo)).rejects.toThrow(/tag.*deleted.*bring_back/);
    await deleted("new");
    await proposals.bringBack(copy);
    expect((await proposals.returnTo(old!.copy, typo)).difference).toEqual({ tr: { from: "İkinci", to: "Yeni" } });
  });

  it("stops saving a post or topic that names it, also when it goes while the post is being saved", async () => {
    await add("new");
    await add("other");
    const topic = await topicWith({ matchAny: ["new"] });
    const second = { slug: "second", matchAll: ["new"], matchAny: [], ...Object.fromEntries(["tr", "en"].map((l) => [l, { title: "T", description: "D", intro: "I" }])) };
    const newTopic = await proposals.newTopic(second as unknown as Parameters<typeof proposals.newTopic>[0]);
    const draft = await draftWith([]);
    const gone = { new: (await propose("new")).proposal, other: (await propose("other")).proposal };
    const whileSaving = (proposal: string) => createPostSaver({
      db, images: { put, delete: remove }, draw, clearPages,
      render: async () => {
        await proposals.apply(proposal);
        return { html: "", rawHtml: [] };
      },
    });
    await expect(whileSaving(gone.new).change(draft, { tags: ["edge", "new"] }, { revised: false })).rejects.toThrow('tag "new" does not exist');
    await expect(
      whileSaving(gone.other).createDrafts([{ locale: "en", draft: { slug: "late", title: "T", description: "D", markdown: "M", tags: ["other"] } }]),
    ).rejects.toThrow('tag "other" does not exist');
    for (const { proposal } of [topic, newTopic]) await expect(proposals.apply(proposal)).rejects.toThrow('tag "new" does not exist');
    expect((await getPost(db, "en", "mine"))!).toMatchObject({ tags: [], revision: 1 });
    expect(await row("late")).toBeNull();
    expect(await db.prepare("SELECT count(*) AS n FROM topics").first("n")).toBe(1);
  });

  it("is left out of a draft that comes back without it, and named", async () => {
    await add("new");
    await draftWith(["new", "edge", "laravel"]);
    const applied = await proposals.apply((await proposals.deletion({ post: { locale: "en", slug: "mine" } })).proposal);
    if (applied.kind !== "deleted post") throw new Error("Not a deletion");
    await deleted("new");
    expect(await proposals.bringBack(applied.copy)).toMatchObject({ kind: "post", tagsLeftOut: ["new"] });
    expect((await getPost(db, "en", "mine"))!.tags).toEqual(["edge", "laravel"]);
    const { results } = await db.prepare("SELECT position FROM post_tags WHERE post_id = ? ORDER BY position").bind((await row("mine"))!.id).all();
    expect(results.map((r) => r.position)).toEqual([0, 1]);
  });
});

describe("deleting and bringing back a topic", () => {
  const text = (title: string) => ({ title, description: "About it", intro: "Read on" });
  const add = async (slug: string, title = "New") =>
    proposals.apply((await proposals.newTopic({ slug, matchAll: ["laravel"], matchAny: [], tr: text(`${title} tr`), en: text(title) })).proposal);
  const topic = (slug: string) => db.prepare("SELECT * FROM topics WHERE slug = ?").bind(slug).first<{ revision: number }>();
  const order = async () => (await createStore(db).topics("en")).map(({ slug }) => slug);
  const propose = (slug: string) => proposals.deletion({ topic: slug });
  const deleted = async (slug: string) => {
    const applied = await proposals.apply((await propose(slug)).proposal);
    if (applied.kind !== "deleted topic") throw new Error("Not a deletion");
    return applied.copy;
  };
  const broughtBack = async (copy: number) => {
    const answer = await proposals.bringBack(copy);
    if (answer.kind !== "topic") throw new Error("Not a topic");
    return answer;
  };
  const back = async (copy: number) => proposals.apply((await broughtBack(copy)).proposal);

  it("goes after the yes, and comes back at the end of the order after another one", async () => {
    await add("second");
    await add("third");
    const before = await everything();
    const proposal = await propose("second");
    expect(proposal).toMatchObject({ deletes: { topic: "second", matchAll: ["laravel"], en: text("New") }, publishedPosts: ["en/sample-post"] });
    expect(await everything()).toBe(before);
    vi.clearAllMocks();
    expect(await proposals.apply(proposal.proposal)).toEqual({ kind: "deleted topic", topic: "second", copy: expect.any(Number), pageCache: "done" });
    expect(clearPages).toHaveBeenCalledOnce();
    expect(await order()).toEqual(["sample-topic", "third"]);

    const [listed] = await deleting.list();
    expect(listed).toMatchObject({ kind: "topic", address: "second", title: { tr: "New tr", en: "New" } });
    const gone = await everything();
    const answer = await broughtBack(listed!.copy);
    expect(answer).toMatchObject({ bringsBack: { topic: "second", en: text("New") }, publishedPosts: ["en/sample-post"] });
    expect(await everything()).toBe(gone);
    expect(await proposals.apply(answer.proposal)).toEqual({ kind: "topic", topic: "second", pageCache: "done" });
    expect(await order()).toEqual(["sample-topic", "third", "second"]);
    expect(await topic("second")).toMatchObject({ revision: 2 });
    expect((await createStore(db).topics("en"))[2]).toMatchObject(text("New"));
    expect(await deleting.list()).toEqual([]);
    await expect(proposals.bringBack(listed!.copy)).rejects.toThrow("Nothing deleted has the copy");
  });

  it("is refused when it changed since", async () => {
    const { proposal } = await propose("sample-topic");
    await proposals.apply((await proposals.topic("sample-topic", { en: { title: "Better" } })).proposal);
    await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    expect(await order()).toEqual(["sample-topic"]);
    await expect(propose("nope")).rejects.toThrow("no topic nope");
  });

  it("starts above every deleted topic at that address, so that no old proposal fits it", async () => {
    await add("second", "First life");
    await proposals.apply((await proposals.topic("second", { en: { title: "First life, better" } })).proposal);
    const old = [await propose("second"), await proposals.topic("second", { en: { title: "X" } })];
    const first = await deleted("second");
    await add("second", "Second life");
    expect(await topic("second")).toMatchObject({ revision: 3 });
    for (const { proposal } of old) await expect(proposals.apply(proposal)).rejects.toThrow("changed in the meantime");
    const second = await deleted("second");
    expect((await deleting.list()).map(({ copy }) => copy)).toEqual([second, first]);
    await back(first);
    expect(await topic("second")).toMatchObject({ revision: 4 });
    expect((await deleting.list()).map(({ copy }) => copy)).toEqual([second]);
  });

  it("does not come back to a taken address, and says what is there", async () => {
    await add("second");
    const copy = await deleted("second");
    const proposal = await broughtBack(copy);
    await add("second", "Other");
    await expect(proposals.bringBack(copy)).rejects.toThrow(/topic second.*Other/);
    await expect(proposals.apply(proposal.proposal)).rejects.toThrow(/topic second.*Other/);
    await expect(proposals.bringBack(copy, "elsewhere")).rejects.toThrow("Only a draft");
  });

  it("comes back once, also with two proposals", async () => {
    await add("second");
    const copy = await deleted("second");
    const twice = [await broughtBack(copy), await broughtBack(copy)];
    await proposals.apply(twice[0]!.proposal);
    await expect(proposals.apply(twice[1]!.proposal)).rejects.toThrow("Nothing deleted has the copy");
    await deleted("second");
    await expect(proposals.apply(twice[1]!.proposal)).rejects.toThrow("Nothing deleted has the copy");
  });

  it("needs its tags to come back", async () => {
    await addTag(db, { slug: "new", tr: "Yeni", en: "New" });
    await add("second");
    await proposals.apply((await proposals.topic("second", { matchAny: ["new"] })).proposal);
    const copy = await deleted("second");
    const proposal = await broughtBack(copy);
    await proposals.apply((await proposals.deletion({ tag: "new" })).proposal);
    await expect(proposals.bringBack(copy)).rejects.toThrow('tag "new" does not exist');
    await expect(proposals.apply(proposal.proposal)).rejects.toThrow('tag "new" does not exist');
  });

  it("is ignored by a return to an older order, and can't be returned to while it is deleted", async () => {
    await add("second");
    await add("third");
    await proposals.apply((await proposals.topicOrder(["third", "second", "sample-topic"])).proposal);
    const [copy] = await proposals.copiesOfOrder();
    await proposals.apply((await proposals.topic("second", { en: { title: "X" } })).proposal);
    const [old] = await proposals.copiesOfTopic("second");
    await deleted("second");
    await proposals.apply((await proposals.returnTo(copy!.copy, rewrite)).proposal);
    expect(await order()).toEqual(["sample-topic", "third"]);
    await expect(proposals.returnTo(old!.copy, rewrite)).rejects.toThrow(/topic.*deleted.*bring_back/);
  });
});
