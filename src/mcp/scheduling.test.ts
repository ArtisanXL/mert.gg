import { beforeEach, describe, expect, it, vi } from "vitest";
import { publishScheduled } from "~/lib/publish-scheduled";
import { createPictures } from "~/lib/pictures";
import { createPostSaver, type PostSaver } from "~/lib/save-post";
import { createStore } from "~/lib/store";
import { sampleDatabase } from "~/lib/test-database";
import { fakeBucket, fakeImages } from "~/lib/test-pictures";
import { listPosts } from "./content.ts";
import { createDraftTools } from "./drafts.ts";
import { createProposals } from "./proposals.ts";

const START = "2026-06-01T10:00:00.000Z";
const NINE_ON_FRIDAY = "2026-06-05T09:00";

let db: D1Database;
let time: Date;
let saver: PostSaver;
let proposals: ReturnType<typeof createProposals>;
let drafts: ReturnType<typeof createDraftTools>;
const draw = vi.fn(async (_: unknown) => new Uint8Array([1]));
const clearPages = vi.fn(async () => {});

const savesTo = (database: D1Database) =>
  createPostSaver({
    db: database, images: { put: vi.fn(), delete: vi.fn() } as unknown as R2Bucket, draw, clearPages, now: () => time,
    render: async (markdown) => ({ html: `<p>${markdown}</p>`, rawHtml: [] }),
  });

beforeEach(async () => {
  vi.resetAllMocks();
  draw.mockResolvedValue(new Uint8Array([1]));
  db = await sampleDatabase();
  time = new Date(START);
  saver = savesTo(db);
  const pictures = createPictures({ db, bucket: fakeBucket().bucket, images: fakeImages({ width: 1, height: 1 }).images });
  proposals = createProposals(db, async () => saver, { pictures, fetchElsewhere: async () => new Response() }, () => time);
  drafts = createDraftTools(db, async () => saver);
});

const draft = { locale: "en", slug: "sample-draft" } as const;
const run = (saveWith = saver) => publishScheduled({ db, loadSaver: async () => saveWith, now: () => time });
const runAt = (at: string) => {
  time = new Date(at);
  return run();
};
const find = async (slug: string) => (await listPosts(db, {})).find((post) => post.slug === slug)!;
const propose = async (wanted = NINE_ON_FRIDAY) => proposals.schedule({ ...draft, revision: (await find(draft.slug)).revision }, wanted);
const schedule = async (wanted?: string) => proposals.apply((await propose(wanted)).proposal);
const seenByReaders = async (locale: "tr" | "en" = "en") => (await createStore(db).posts(locale)).map(({ slug }) => slug);

describe("a scheduled draft", () => {
  it("is published at its time and not before, dated with the moment it comes out", async () => {
    await schedule();
    await runAt("2026-06-05T05:55:00.000Z");
    expect(await seenByReaders()).not.toContain("sample-draft");
    await runAt("2026-06-05T06:00:07.000Z");
    expect(await seenByReaders()).toContain("sample-draft");
    expect(await find("sample-draft")).toMatchObject({ status: "published", publishedAt: "2026-06-05T06:00:07.000Z", revisedAt: null });
    expect(draw).toHaveBeenCalledOnce();
    expect(clearPages).toHaveBeenCalledOnce();
    await runAt("2026-06-05T06:05:00.000Z");
    expect(draw).toHaveBeenCalledOnce();
    expect(clearPages).toHaveBeenCalledOnce();
  });

  it("keeps the date of a post that was published before", async () => {
    await proposals.apply((await proposals.post({ ...draft, revision: 1 }, { status: "published" }, { typo: false })).proposal);
    await proposals.apply((await proposals.post({ ...draft, revision: 2 }, { status: "draft" }, { typo: false })).proposal);
    const proposal = await propose();
    expect(proposal.posts[0]).toMatchObject({ publishDate: `stays ${START}`, sinceLastPublished: {} });
    await proposals.apply(proposal.proposal);
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await find("sample-draft")).toMatchObject({ status: "published", publishedAt: START });
  });

  it("is shown with its time in the list of posts until it is published", async () => {
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
    await schedule();
    expect((await find("sample-draft")).schedule).toEqual({ publishes: expect.stringMatching(/Friday.*5 June 2026.*09:00 in Istanbul/) });
    expect(await find("sample-post")).not.toHaveProperty("schedule");
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
  });

  it("is published once by two runs at the same moment", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await schedule();
    time = new Date("2026-06-05T06:00:00.000Z");
    await Promise.all([run(), run()]);
    expect(await find("sample-draft")).toMatchObject({ status: "published", revision: 2 });
    expect(await proposals.copiesOfPost(draft)).toHaveLength(1);
    await run();
    expect(await find("sample-draft")).toMatchObject({ revision: 2 });
  });

  it("clears the pages once for all that one run publishes", async () => {
    const [second] = await saver.createDrafts([{ locale: "en", draft: { slug: "second", title: "Second", description: "More", markdown: "Text" } }]);
    await schedule();
    await proposals.apply((await proposals.schedule({ locale: "en", slug: "second", revision: second!.revision }, "2026-06-05T08:58")).proposal);
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).toEqual(expect.arrayContaining(["sample-draft", "second"]));
    expect(clearPages).toHaveBeenCalledOnce();
  });
});

describe("the time", () => {
  it("is said back with the day of the week, and has no offset", async () => {
    expect((await propose()).publishes).toMatch(/Friday.*5 June 2026.*09:00 in Istanbul/);
    for (const wrong of ["2026-06-05T09:00+03:00", "2026-06-05T09:00Z", "2026-02-30T09:00", "2026-06-05", "2026-06-05T25:00", "tomorrow"]) {
      await expect(propose(wrong), wrong).rejects.toMatchObject({ reason: "invalid", message: expect.stringContaining("without an offset") });
    }
  });

  it("is in the next year, when proposed and when applied", async () => {
    await expect(propose("2026-06-01T13:00")).rejects.toThrow("has passed");
    await expect(propose("2027-06-01T13:01")).rejects.toThrow("more than a year ahead");
    await propose("2027-06-01T13:00");
    const { proposal } = await propose("2026-06-01T13:30");
    time = new Date("2026-06-01T10:30:00.000Z");
    await expect(proposals.apply(proposal)).rejects.toThrow("has passed");
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
  });
});

describe("a schedule", () => {
  const edit = async (title = "Changed") =>
    drafts.edit({ ...draft, revision: (await find(draft.slug)).revision }, { title }, { typo: false });

  it("changes nothing until it is applied, and is refused when the draft changed since", async () => {
    const { proposal } = await propose();
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
    await edit();
    await expect(proposals.apply(proposal)).rejects.toMatchObject({ reason: "changed" });
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
  });

  it("is only for a draft", async () => {
    await expect(proposals.schedule({ locale: "en", slug: "sample-post", revision: 1 }, NINE_ON_FRIDAY)).rejects.toThrow("already published");
  });

  it("replaces an earlier one", async () => {
    await schedule();
    expect(await schedule("2026-06-06T10:00")).toMatchObject({ posts: ["en/sample-draft"], unscheduled: expect.stringContaining("Friday") });
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await find("sample-draft")).toMatchObject({ status: "draft", schedule: { publishes: expect.stringContaining("Saturday") } });
    await runAt("2026-06-06T07:00:00.000Z");
    expect(await seenByReaders()).toContain("sample-draft");
  });

  it("goes with any change to the draft, and the answer says so", async () => {
    await schedule();
    expect((await edit()).unscheduled).toMatch(/^en\/sample-draft will not be published on Friday/);
    expect((await edit("Again")).unscheduled).toBeUndefined();
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).not.toContain("sample-draft");
  });

  it("goes when a counterpart is linked to the draft, new or old", async () => {
    await schedule();
    const text = { slug: "taslak", title: "Taslak", description: "Kısa", markdown: "Metin" };
    const [turkish] = await drafts.create({ tr: text, counterpart: "sample-draft" });
    expect(turkish!.unscheduled).toContain("en/sample-draft");
    expect(await find("sample-draft")).not.toHaveProperty("schedule");

    await drafts.edit({ ...draft, revision: 2 }, { counterpart: null }, { typo: false });
    await schedule();
    await drafts.edit({ locale: "tr", slug: "taslak", revision: 1 }, { counterpart: null }, { typo: false });
    const linked = await drafts.edit({ locale: "tr", slug: "taslak", revision: 2 }, { counterpart: "sample-draft" }, { typo: false });
    expect(linked.unscheduled).toContain("en/sample-draft");
  });

  it("goes when a draft is linked to one that kept the key of a counterpart it lost", async () => {
    const text = { title: "Text", description: "Short", markdown: "Words" };
    await drafts.create({ tr: { ...text, slug: "bir" }, en: { ...text, slug: "one" } });
    await drafts.edit({ locale: "tr", slug: "bir", revision: 1 }, { counterpart: null }, { typo: false });
    const one = { locale: "en", slug: "one" } as const;
    await proposals.apply((await proposals.schedule({ ...one, revision: 1 }, NINE_ON_FRIDAY)).proposal);
    const { proposal: older } = await proposals.schedule({ ...one, revision: 1 }, NINE_ON_FRIDAY);
    const [second] = await drafts.create({ tr: { ...text, slug: "iki" }, counterpart: "one" });
    expect(second!.unscheduled).toContain("en/one");
    await expect(proposals.apply(older)).rejects.toMatchObject({ reason: "changed" });
  });

  it("stays when the counterpart is edited and named as the counterpart it already has", async () => {
    const text = { title: "Text", description: "Short", markdown: "Words" };
    await drafts.create({ tr: { ...text, slug: "bir" }, en: { ...text, slug: "one" } });
    await proposals.apply((await proposals.schedule({ locale: "en", slug: "one", revision: 1 }, NINE_ON_FRIDAY)).proposal);
    const edited = await drafts.edit({ locale: "tr", slug: "bir", revision: 1 }, { title: "Yeni", counterpart: "one" }, { typo: false });
    expect(edited.unscheduled).toBeUndefined();
    expect(await find("one")).toHaveProperty("schedule");
  });

  it("goes when the draft is deleted, and does not come back with it", async () => {
    await schedule();
    const { proposal } = await proposals.deletion({ post: draft });
    const deleted = await proposals.apply(proposal);
    expect(deleted).toMatchObject({ kind: "deleted post", unscheduled: expect.stringContaining("en/sample-draft") });
    await proposals.bringBack((deleted as { copy: number }).copy);
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).not.toContain("sample-draft");
  });

  it("goes when the owner publishes the draft at once", async () => {
    await schedule();
    await proposals.apply((await proposals.post({ ...draft, revision: 1 }, { status: "published" }, { typo: false })).proposal);
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await find("sample-draft")).toMatchObject({ status: "published", revision: 2, publishedAt: START });
  });

  it("stays through a refresh, a renamed tag and a changed topic", async () => {
    await schedule();
    await proposals.apply((await proposals.refresh()).proposal);
    await proposals.apply((await proposals.tag("edge", { en: "The edge" })).proposal);
    const topic = (await db.prepare("SELECT slug FROM topics").first<string>("slug"))!;
    await proposals.apply((await proposals.topic(topic, { en: { title: "Another" } })).proposal);
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).toContain("sample-draft");
  });

  it("can be cancelled at once", async () => {
    await schedule();
    expect(await drafts.cancelSchedule(draft)).toMatchObject({ cancelled: { posts: ["en/sample-draft"], time: expect.stringContaining("Friday") } });
    await expect(drafts.cancelSchedule(draft)).rejects.toMatchObject({ reason: "missing" });
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).not.toContain("sample-draft");
  });
});

describe("both languages", () => {
  const text = { title: "Pair", description: "About it", markdown: "Text" };
  const english = { locale: "en", slug: "pair" } as const;
  const turkish = { locale: "tr", slug: "cift" } as const;

  beforeEach(async () => {
    await drafts.create({ tr: { ...text, slug: "cift" }, en: { ...text, slug: "pair" }, tags: ["edge"] });
  });

  const proposePair = async (revisions = [1, 1]) =>
    proposals.schedule({ ...english, revision: revisions[0]!, counterpartRevision: revisions[1] }, NINE_ON_FRIDAY);
  const schedulePair = async () => proposals.apply((await proposePair()).proposal);

  it("are shown in full, and count as published for each other", async () => {
    const { posts, checks } = await proposePair();
    expect(posts).toMatchObject([
      { post: "en/pair", revision: 1, readersGet: { title: "Pair", counterpart: { address: "tr/cift", status: "published" } } },
      { post: "tr/cift", revision: 1, readersGet: { title: "Pair", counterpart: { address: "en/pair", status: "published" } } },
    ]);
    expect(checks.warnings).toEqual([]);
    const alone = await proposals.schedule({ ...english, revision: 1 }, NINE_ON_FRIDAY);
    expect(alone.checks.warnings).toEqual([{ post: "en/pair", problem: "The counterpart tr/cift stays a draft." }]);
  });

  it("come out at the same moment", async () => {
    expect(await schedulePair()).toMatchObject({ posts: ["en/pair", "tr/cift"] });
    await runAt("2026-06-05T06:00:07.000Z");
    expect(await find("pair")).toMatchObject({ status: "published", publishedAt: "2026-06-05T06:00:07.000Z" });
    expect(await find("cift")).toMatchObject({ status: "published", publishedAt: "2026-06-05T06:00:07.000Z" });
    expect(draw).toHaveBeenCalledTimes(2);
    expect(clearPages).toHaveBeenCalledOnce();
  });

  it("are both published or neither", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await schedulePair();
    await db.prepare("UPDATE posts SET description = '' WHERE slug = 'cift'").all();
    await runAt("2026-06-05T06:00:00.000Z");
    for (const slug of ["pair", "cift"]) {
      expect(await find(slug)).toMatchObject({ status: "draft", revision: 1, schedule: { reason: expect.stringContaining("description") } });
    }
  });

  it("are both no longer scheduled when one changes, and the answer names both", async () => {
    await schedulePair();
    const { unscheduled } = await drafts.edit({ ...turkish, revision: 1 }, { title: "Yeni" }, { typo: false });
    expect(unscheduled).toMatch(/^en\/pair and tr\/cift will not be published on Friday/);
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders("en")).not.toContain("pair");
    expect(await seenByReaders("tr")).not.toContain("cift");
  });

  it("are refused when either changed, before or after the proposal", async () => {
    await expect(proposePair([1, 2])).rejects.toMatchObject({ reason: "changed", message: expect.stringContaining("tr/cift") });
    const { proposal } = await proposePair();
    await drafts.edit({ ...turkish, revision: 1 }, { title: "Yeni" }, { typo: false });
    await expect(proposals.apply(proposal)).rejects.toMatchObject({ reason: "changed" });
    expect(await find("pair")).not.toHaveProperty("schedule");
  });

  it("need a counterpart that is a draft", async () => {
    await expect(proposals.schedule({ ...draft, revision: 1, counterpartRevision: 1 }, NINE_ON_FRIDAY)).rejects.toThrow("no counterpart");
    await proposals.apply((await proposals.post({ ...turkish, revision: 1 }, { status: "published" }, { typo: false })).proposal);
    await expect(proposePair([1, 2])).rejects.toThrow("tr/cift is already published");
  });

  it("can be replaced by a schedule for one of them, which says that the other has none any more", async () => {
    await schedulePair();
    const alone = await proposals.schedule({ ...english, revision: 1 }, "2026-06-06T10:00");
    expect(await proposals.apply(alone.proposal)).toMatchObject({ posts: ["en/pair"], unscheduled: expect.stringContaining("tr/cift") });
    expect(await find("cift")).not.toHaveProperty("schedule");
  });
});

describe("a draft that could not be published", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  const failingBatches = (after: "before saving" | "after saving") =>
    savesTo({
      prepare: (sql: string) => db.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        if (after === "after saving") await db.batch(statements);
        throw new Error("Network connection lost.");
      },
    } as unknown as D1Database);

  it("is tried again until an hour after its time", async () => {
    await schedule();
    time = new Date("2026-06-05T06:00:00.000Z");
    await run(failingBatches("before saving"));
    expect(await find("sample-draft")).toMatchObject({ status: "draft", schedule: { lastTry: expect.stringContaining("Network connection lost") } });
    await runAt("2026-06-05T07:00:00.000Z");
    expect(await find("sample-draft")).toMatchObject({ status: "published", publishedAt: "2026-06-05T07:00:00.000Z" });
  });

  it("is missed when it is more than an hour late, and the list says so until the draft changes", async () => {
    await schedule();
    time = new Date("2026-06-05T06:55:00.000Z");
    await run(failingBatches("before saving"));
    await runAt("2026-06-05T07:00:01.000Z");
    await runAt("2026-06-05T07:05:00.000Z");
    const { status, revision, schedule: shown } = await find("sample-draft");
    expect({ status, shown }).toEqual({
      status: "draft", shown: { notPublished: expect.stringContaining("Friday"), reason: expect.stringMatching(/more than an hour late.*Network connection lost/) },
    });
    expect((await drafts.edit({ ...draft, revision }, { title: "Changed" }, { typo: false })).unscheduled).toBeUndefined();
    expect(await find("sample-draft")).not.toHaveProperty("schedule");
  });

  it("is refused for good, with the reason, until it gets a new schedule or that is cancelled", async () => {
    await schedule();
    await db.prepare("UPDATE posts SET description = '' WHERE slug = 'sample-draft'").all();
    await runAt("2026-06-05T06:00:00.000Z");
    await db.prepare("UPDATE posts SET description = 'Good' WHERE slug = 'sample-draft'").all();
    await runAt("2026-06-05T06:05:00.000Z");
    expect(await find("sample-draft")).toMatchObject({
      status: "draft", schedule: { notPublished: expect.stringContaining("Friday"), reason: expect.stringContaining("description") },
    });
    await schedule("2026-06-06T10:00");
    expect((await find("sample-draft")).schedule).toEqual({ publishes: expect.stringContaining("Saturday") });
  });

  it("is published once when the save succeeded but reported an error", async () => {
    await schedule();
    time = new Date("2026-06-05T06:00:00.000Z");
    await run(failingBatches("after saving"));
    await runAt("2026-06-05T06:05:00.000Z");
    expect(await find("sample-draft")).toMatchObject({ status: "published", revision: 2, publishedAt: "2026-06-05T06:00:00.000Z" });
    expect(draw).toHaveBeenCalledOnce();
    expect(clearPages).toHaveBeenCalledOnce();
  });

  it("gets the share image of its newest title when it is edited while an older one is drawn", async () => {
    await schedule();
    draw.mockImplementationOnce(async () => {
      await saver.change({ id: (await db.prepare("SELECT id FROM posts WHERE slug = 'sample-draft'").first<number>("id"))!, revision: 2 }, { title: "Newest" }, { revised: false });
      return new Uint8Array([1]);
    });
    await runAt("2026-06-05T06:00:00.000Z");
    await runAt("2026-06-05T06:05:00.000Z");
    expect(draw).toHaveBeenCalledTimes(3);
    expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Newest" }));
  });

  it("gets its share image and shows on cached pages later, also when the hour has passed", async () => {
    await schedule();
    draw.mockRejectedValue(new Error("no memory"));
    clearPages.mockRejectedValueOnce(new Error("too many"));
    await runAt("2026-06-05T06:00:00.000Z");
    expect(await seenByReaders()).toContain("sample-draft");
    await runAt("2026-06-05T06:05:00.000Z");
    await runAt("2026-06-05T06:10:00.000Z");
    expect(clearPages).toHaveBeenCalledTimes(2);
    draw.mockResolvedValue(new Uint8Array([1]));
    await runAt("2026-06-05T08:00:00.000Z");
    expect(draw).toHaveBeenCalledTimes(4);
    expect(clearPages).toHaveBeenCalledTimes(3);
    await runAt("2026-06-05T08:05:00.000Z");
    expect(draw).toHaveBeenCalledTimes(4);
    expect(clearPages).toHaveBeenCalledTimes(3);
  });
});
