import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "~/i18n";
import { createPostSaver, type PostSaver, type SavedPost } from "~/lib/save-post";
import { createStore } from "~/lib/store";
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
  saver = createPostSaver({ db, images: { put }, render: async (markdown) => ({ html: `<p>${markdown}</p>`, rawHtml: [] }), draw, clearPages, now });
  proposals = createProposals(db, async () => saver, now);
});

const row = (slug: string) => db.prepare("SELECT * FROM posts WHERE slug = ?").bind(slug).first<Record<string, unknown>>();
const everything = async () =>
  JSON.stringify(await Promise.all(["posts", "post_tags", "tags", "pages", "topics", "topic_texts", "previous_copies"].map(async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results)));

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

  it("publishes only what the preview shows, and can link the counterpart at the same time", async () => {
    await expect(post("sample-draft", { status: "published", title: "Unseen", tags: ["edge"] })).rejects.toThrow("new title, tags. Use edit_draft first");
    await published("yalniz", { locale: "tr" });
    expect(await post("sample-draft", { status: "published", counterpart: "yalniz" })).toMatchObject({
      difference: { counterpart: { from: null, to: "tr/yalniz" } },
      readersGet: { counterpart: { address: "tr/yalniz", status: "published" } },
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
      db, images: { put }, draw, clearPages,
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
