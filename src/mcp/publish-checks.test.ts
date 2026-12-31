import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "~/i18n";
import { createRenderer } from "~/lib/markdown";
import type { PostState } from "~/lib/save-post";
import { sampleDatabase } from "~/lib/test-database";
import { checkBeforePublishing } from "./publish-checks.ts";
import type { Counterpart } from "./what-readers-get.ts";

const render = await createRenderer();
const PREVIEW = "https://1a2b3c4d-web.someone.workers.dev/en/";

let db: D1Database;
let elsewhere: Record<string, () => Response | Promise<Response>>;
let requests: Request[];

beforeEach(async () => {
  db = await sampleDatabase();
  elsewhere = {};
  requests = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const fetchElsewhere = async (address: string, init: RequestInit) => {
  const request = new Request(address, init);
  requests.push(request);
  const answer = elsewhere[address];
  if (!answer) throw new TypeError("Network connection lost.");
  return answer();
};

interface Written extends Partial<PostState> {
  counterpart?: Counterpart | null;
}

const asPublished = async ({ counterpart = { address: "tr/ornek-yazi", status: "published" }, ...fields }: Written) => {
  const post: PostState = {
    locale: "en" as Locale, slug: "asked", title: "Asked", description: "About it", markdown: "Text", tags: ["edge"],
    translationKey: null, featured: false, noindex: false, canonical: null, image: null, status: "published",
    publishedAt: null, revisedAt: null, firstPublishedAt: null, createdAt: "2026-06-01T10:00:00.000Z", ...fields,
  };
  return { post, html: (await render(post.markdown)).html, counterpart };
};

const check = async (...posts: Written[]) => checkBeforePublishing(db, await Promise.all(posts.map(asPublished)), fetchElsewhere);
const checkText = (...lines: string[]) => check({ markdown: lines.join("\n\n") });
const addresses = (items: { address?: string }[]) => items.map(({ address }) => address);
const redirect = (to: string) => () => new Response("Moved", { status: 302, headers: { Location: to } });
const status = (code: number) => () => new Response(code === 204 ? null : "Answer", { status: code });
const NOTHING = { warnings: [], notChecked: [] };

describe("links to the site", () => {
  it("are fine to posts, topics, tags, pages and pictures that are there", async () => {
    await db.prepare("INSERT INTO pictures (address, width, height, created_at) VALUES ('/pictures/a.webp', 1, 1, '2026-06-01')").all();
    const topic = await db.prepare("SELECT slug FROM topics").first("slug");
    expect(await checkText(
      "[a](/en/blog/sample-post/) [b](https://mert.gg/tr/blog/ornek-yazi?x=1#part) [c](../sample-post/)",
      `[a](/en/topics/${topic}/) [b](/tr/tags/edge/) [c](/) [d](/en/) [e](/tr/about/) [f](/en/cv) [g](/en/blog/) [h](/tr/tags)`,
      "![A](/pictures/a.webp) [a](/pictures/a.webp)",
    )).toEqual(NOTHING);
    expect(requests).toEqual([]);
  });

  it("are a warning to a draft or to nothing", async () => {
    const { warnings, notChecked } = await checkText(
      "[a](/en/blog/sample-draft/) [b](/en/blog/nope/) [c](/en/topics/nope/) [d](/en/tags/nope/)", "![A](/pictures/nope.webp)",
    );
    expect(warnings).toEqual([
      { post: "en/asked", address: "/en/blog/sample-draft/", problem: expect.stringContaining("draft") },
      ...["/en/blog/nope/", "/en/topics/nope/", "/en/tags/nope/", "/pictures/nope.webp"].map((address) => (
        { post: "en/asked", address, problem: expect.stringContaining("nothing") }
      )),
    ]);
    expect(notChecked).toEqual([]);
  });

  it("are a warning to a tag that no published post in that language has, because readers get no page there", async () => {
    await db.prepare("INSERT INTO tags (slug, label_tr, label_en) VALUES ('fresh', 'Yeni', 'Fresh')").all();
    const markdown = "[a](/en/tags/fresh/) [b](/tr/tags/fresh/)";
    expect(addresses((await check({ markdown })).warnings)).toEqual(["/en/tags/fresh/", "/tr/tags/fresh/"]);
    expect(addresses((await check({ markdown, tags: ["fresh"] })).warnings)).toEqual(["/tr/tags/fresh/"]);
  });

  it("are not checked to anything else there", async () => {
    const { warnings, notChecked } = await checkText("[a](/en/rss.xml) [b](/en/nope/) ![A](/avatar.svg)");
    expect(warnings).toEqual([]);
    expect(addresses(notChecked)).toEqual(["/en/rss.xml", "/en/nope/", "/avatar.svg"]);
    expect(requests).toEqual([]);
  });

  it("are a warning to the MCP hostname and previews, which are never asked", async () => {
    const hidden = ["https://mcp.mert.gg/preview/en/sample-post/", "http://MCP.mert.gg.:8443/", PREVIEW, "/preview/en/sample-post/"];
    elsewhere["https://moved.example/"] = redirect(PREVIEW);
    const { warnings } = await checkText(...hidden.map((address) => `[a](${address})`), "[a](https://moved.example/)");
    expect(warnings).toHaveLength(5);
    for (const { problem } of warnings) expect(problem).toContain("readers can't open");
    expect(requests.map(({ url }) => url)).toEqual(["https://moved.example/"]);
  });

  it("are ignored within the page, and so are mail links and what is in code or comments", async () => {
    expect(await checkText(
      "[a](#part) [b](mailto:owner@example.com) [c](/en/blog/asked/#part)", "`[a](/en/blog/nope/)`", '<!-- <a href="/en/blog/nope/">a</a> -->',
    )).toEqual(NOTHING);
  });
});

describe("links to other sites", () => {
  it("are asked once each, also from two posts, without credentials", async () => {
    elsewhere = { "https://a.example/x?b=1&c=2": status(200), "https://b.example/": status(204) };
    const markdown = "[a](https://a.example/x?b=1&c=2) [b](https://a.example/x?b=1&c=2#part) [c](https://b.example)";
    expect(await check({ markdown }, { markdown, slug: "other" })).toEqual(NOTHING);
    expect(requests.map(({ url }) => url)).toEqual(["https://a.example/x?b=1&c=2", "https://b.example/"]);
    for (const { headers, method } of requests) expect([method, headers.has("Cookie"), headers.has("Authorization")]).toEqual(["GET", false, false]);
  });

  it("are broken on 404 and 410, and not checked on every other failure", async () => {
    elsewhere = Object.fromEntries([404, 410, 403, 429, 500].map((code) => [`https://a.example/${code}`, status(code)]));
    const { warnings, notChecked } = await checkText(
      ...[404, 410, 403, 429, 500, "lost"].map((path) => `[a](https://a.example/${path})`),
      "[a](https://owner:secret@a.example/) [b](https://[broken) [c](tel:123)",
    );
    expect(warnings).toEqual([404, 410].map((code) => (
      { post: "en/asked", address: `https://a.example/${code}`, problem: expect.stringContaining(String(code)) }
    )));
    expect(notChecked.map(({ reason }) => reason)).toEqual([
      expect.stringContaining("403"), expect.stringContaining("429"), expect.stringContaining("500"), expect.stringContaining("did not answer"),
      expect.stringContaining("password"), expect.any(String), expect.any(String),
    ]);
    expect(requests).toHaveLength(6);
  });

  it("cover pictures on other sites", async () => {
    elsewhere["https://a.example/a.png"] = status(404);
    expect(addresses((await checkText("![A](https://a.example/a.png) ![A](data:image/png;base64,AA==)")).warnings)).toEqual(["https://a.example/a.png"]);
  });

  it("are followed where they lead, also back to the site, but not for ever", async () => {
    elsewhere = {
      "https://a.example/gone": redirect("/404"), "https://a.example/404": status(404),
      "https://a.example/draft": redirect("https://mert.gg/en/blog/sample-draft/"),
      "https://a.example/mine": redirect("https://mert.gg/en/blog/sample-post/"),
      "https://a.example/round": redirect("https://a.example/round"),
      "https://a.example/nowhere": status(302),
    };
    const { warnings, notChecked } = await checkText(...["gone", "draft", "mine", "round", "nowhere"].map((path) => `[a](https://a.example/${path})`));
    expect(addresses(warnings)).toEqual(["https://a.example/gone", "https://a.example/draft"]);
    expect(addresses(notChecked)).toEqual(["https://a.example/round", "https://a.example/nowhere"]);
    expect(requests.every(({ url }) => url.startsWith("https://a.example/"))).toBe(true);
  });

  it("are asked five at a time, five seconds each and ten in all", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((time) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), time);
      return controller.signal;
    });
    const posts = [await asPublished({ markdown: Array.from({ length: 12 }, (_, index) => `[a](https://a.example/${index})`).join(" ") })];
    let open = 0;
    let most = 0;
    let asked = 0;
    const silent = (_: string, { signal }: RequestInit) =>
      new Promise<Response>((_, reject) => {
        asked++;
        most = Math.max(most, ++open);
        signal!.addEventListener("abort", () => {
          open--;
          reject(signal!.reason);
        });
      });
    let result: Awaited<ReturnType<typeof checkBeforePublishing>> | undefined;
    void checkBeforePublishing(db, posts, silent).then((checks) => (result = checks));
    await vi.advanceTimersByTimeAsync(4_900);
    expect([asked, open]).toEqual([5, 5]);
    await vi.advanceTimersByTimeAsync(200);
    expect([asked, open]).toEqual([10, 5]);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(result!.warnings).toEqual([]);
    expect(result!.notChecked).toHaveLength(12);
    expect([asked, most, open]).toEqual([10, 5, 0]);
  });
});

describe("the post itself", () => {
  const problems = async (written: Written) => (await check(written)).warnings.map(({ problem }) => problem);

  it("needs a counterpart that readers can see", async () => {
    expect(await problems({ counterpart: null })).toEqual([expect.stringContaining("no counterpart")]);
    expect(await problems({ counterpart: { address: "tr/taslak", status: "draft" } })).toEqual([expect.stringContaining("tr/taslak stays a draft")]);
  });

  it("needs a description of at most 160 characters, and a tag", async () => {
    expect(await problems({ description: "ğ😀".repeat(80) })).toEqual([]);
    expect(await problems({ description: "x".repeat(161) })).toEqual([expect.stringContaining("161 characters")]);
    expect(await problems({ tags: [] })).toEqual([expect.stringContaining("no tags")]);
  });

  it("needs a description for every picture", async () => {
    elsewhere = { "https://a.example/a.png": status(200), "https://a.example/a.webp": status(200) };
    const picture = (alt: string) => `<picture><source srcset="https://a.example/a.webp"><img src="https://a.example/a.png"${alt}></picture>`;
    expect(await checkText("![](https://a.example/a.png)")).toEqual({
      warnings: [{ post: "en/asked", address: "https://a.example/a.png", problem: expect.stringContaining("no description") }], notChecked: [],
    });
    expect(await checkText(picture(' alt="A"'))).toEqual(NOTHING);
    expect(addresses((await checkText(picture(""))).warnings)).toEqual(["https://a.example/a.webp", "https://a.example/a.png"]);
  });
});

it("counts posts in one call as published for each other", async () => {
  const en: Written = { slug: "one", markdown: "[a](/tr/blog/bir/)", counterpart: { address: "tr/bir", status: "draft" } };
  const tr: Written = { locale: "tr", slug: "bir", markdown: "[a](/en/blog/one/)", counterpart: { address: "en/one", status: "draft" } };
  expect(await check(en, tr)).toEqual(NOTHING);
  const alone = await check(en);
  expect(alone.warnings.map(({ post }) => post)).toEqual(["en/one", "en/one"]);
});
