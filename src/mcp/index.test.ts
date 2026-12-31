import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp, type McpServices } from "./index.ts";
import { createPostSaver } from "~/lib/save-post";
import { sampleDatabase } from "~/lib/test-database";

const access = { teamDomain: "team.cloudflareaccess.com", audience: "mcp-application" };
const team = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(team.publicKey)), kid: "team", alg: "RS256" }] });

function identity({
  issuer = `https://${access.teamDomain}`,
  audience = access.audience,
  expires = "5m" as string | undefined,
  key = team.privateKey,
} = {}) {
  const token = new SignJWT({ email: "owner@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "team" })
    .setIssuer(issuer)
    .setAudience(audience);
  if (expires) token.setExpirationTime(expires);
  return token.sign(key);
}

async function sampleServices(): Promise<McpServices> {
  const db = await sampleDatabase();
  return {
    db,
    loadSaver: async () => createPostSaver({
      db,
      images: { put: vi.fn() },
      render: async (markdown) => `<p>${markdown}</p>`,
      draw: async () => new Uint8Array([1]),
      clearPages: async () => {},
    }),
    site: vi.fn(async (request: Request) => new Response(`Site: ${request.url}`, {
      headers: { "Cloudflare-CDN-Cache-Control": "public, max-age=300", "Cache-Tag": "page" },
    })),
  };
}

let services: McpServices;
beforeAll(async () => {
  services = await sampleServices();
});

const send = (request: Request, settings = access) => handleMcp(request, services, { access: settings, keys, dev: false });

function call(headers: Record<string, string>, { path = "/", settings = access } = {}) {
  const request = new Request(`https://mcp.mert.gg${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  return send(request, settings);
}

describe("who gets in", () => {
  const signedIn = async (options?: Parameters<typeof identity>[0]) => ({ "Cf-Access-Jwt-Assertion": await identity(options) });

  it("accepts an identity signed by Access, and keeps the answer out of the cache", async () => {
    const response = await call(await signedIn());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("refuses everything else", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const refused = {
      missing: {},
      garbage: { "Cf-Access-Jwt-Assertion": "not-a-token" },
      expired: await signedIn({ expires: "-1m" }),
      "without an end": { "Cf-Access-Jwt-Assertion": await new SignJWT({})
        .setProtectedHeader({ alg: "RS256", kid: "team" })
        .setIssuer(`https://${access.teamDomain}`)
        .setAudience(access.audience)
        .sign(team.privateKey) },
      "another key": await signedIn({ key: stranger.privateKey }),
      "another application": await signedIn({ audience: "other" }),
      "another team": await signedIn({ issuer: "https://other.cloudflareaccess.com" }),
      "another website": { ...(await signedIn()), Origin: "https://example.com" },
      "a script in a preview, in an old browser": { ...(await signedIn()), Origin: "https://mcp.mert.gg" },
      "a script in a preview": { ...(await signedIn()), Origin: "https://mcp.mert.gg", "Sec-Fetch-Site": "same-origin" },
    };
    for (const [name, headers] of Object.entries(refused)) {
      const response = await call(headers as Record<string, string>);
      expect(response.status, name).toBe(403);
      expect(response.headers.get("Cache-Control"), name).toBe("no-store");
    }
  });

  it("refuses everyone while a setting is missing", async () => {
    const headers = await signedIn();
    expect((await call(headers, { settings: { ...access, audience: "" } })).status).toBe(403);
    expect((await call(headers, { settings: { ...access, teamDomain: "" } })).status).toBe(403);
  });

  it("has nothing at other addresses", async () => {
    expect((await call(await signedIn(), { path: "/en/" })).status).toBe(404);
  });
});

let client: Client;
beforeAll(async () => {
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("https://mcp.mert.gg/"), {
      requestInit: { headers: { "Cf-Access-Jwt-Assertion": await identity() } },
      fetch: (url, init) => send(new Request(url, init)),
    }),
  );
});

async function use(name: string, input: Record<string, unknown> = {}) {
  const { content, isError } = await client.callTool({ name, arguments: input });
  const [first] = content as { type: string; text: string }[];
  return { isError, value: isError ? first!.text : JSON.parse(first!.text) };
}

describe("tools", () => {
  it("say which of them only read, and that only applying a proposal needs a yes", async () => {
    const { tools } = await client.listTools();
    const names = (keep: (hints: { readOnlyHint?: boolean; destructiveHint?: boolean }) => unknown) =>
      tools.filter(({ annotations }) => keep(annotations!)).map(({ name }) => name).sort();
    expect(names(({ readOnlyHint }) => readOnlyHint)).toEqual([
      "get_page", "get_post", "list_pages", "list_posts", "list_previous_copies", "list_tags", "list_topics",
    ]);
    expect(names(({ readOnlyHint, destructiveHint }) => !readOnlyHint && destructiveHint === false)).toEqual([
      "add_tag", "create_draft", "edit_draft", "propose_new_topic", "propose_page_change", "propose_post_change", "propose_refresh", "propose_return", "propose_tag_names",
      "propose_topic_change", "propose_topic_order",
    ]);
    expect(names(({ readOnlyHint, destructiveHint }) => !readOnlyHint && destructiveHint !== false)).toEqual(["apply_proposal"]);
  });

  it("list posts, drafts included", async () => {
    const all = (await use("list_posts")).value as { locale: string; status: string }[];
    expect(all).toHaveLength(3);
    expect(all[0]!.status).toBe("draft");
    const turkish = (await use("list_posts", { locale: "tr", status: "published" })).value as unknown[];
    expect(turkish).toHaveLength(1);
    expect((await use("list_posts", { tag: "no-such-tag" })).value).toEqual([]);
  });

  it("read a post and its counterpart", async () => {
    const { value } = await use("get_post", { locale: "en", slug: "sample-post" });
    expect(value).toMatchObject({ status: "published", counterpart: { locale: "tr", slug: "ornek-yazi" } });
    expect(value.markdown.length).toBeGreaterThan(0);
    expect((await use("get_post", { locale: "en", slug: "sample-draft" })).value.status).toBe("draft");
  });

  it("say when something does not exist", async () => {
    expect((await use("get_post", { locale: "tr", slug: "sample-post" })).isError).toBe(true);
    expect((await use("get_page", { locale: "tr", slug: "nope" })).isError).toBe(true);
  });

  it("read pages, topics and tags", async () => {
    const pages = (await use("list_pages")).value;
    expect(pages).toContainEqual({ slug: "about", locales: ["en", "tr"] });
    expect(pages).toHaveLength(4);
    expect(Object.keys((await use("get_page", { locale: "tr", slug: "about" })).value).length).toBeGreaterThan(0);
    const [topic] = (await use("list_topics")).value;
    expect(Object.keys(topic.texts).sort()).toEqual(["en", "tr"]);
    const tags = (await use("list_tags")).value;
    expect(tags).toHaveLength(3);
    expect(tags[0]).toEqual(expect.objectContaining({ slug: expect.any(String), tr: expect.any(String), en: expect.any(String), posts: expect.any(Number) }));
  });
});

describe("writing drafts", () => {
  beforeEach(async () => {
    services = await sampleServices();
  });

  const en = { slug: "cold-start", title: "Cold start", description: "Why it is slow", markdown: "First words" };
  const tr = { slug: "soguk-baslangic", title: "Soğuk başlangıç", description: "Neden yavaş", markdown: "İlk sözler" };
  const read = async (locale: string, slug: string) => (await use("get_post", { locale, slug })).value;

  it("creates both languages, linked, and says where to see them", async () => {
    const { value } = await use("create_draft", { tr, en: { ...en, featured: true }, tags: ["edge"] });
    expect(value.posts).toEqual([
      { locale: "tr", slug: "soguk-baslangic", status: "draft", revision: 1, preview: "https://mcp.mert.gg/preview/tr/soguk-baslangic/" },
      { locale: "en", slug: "cold-start", status: "draft", revision: 1, preview: "https://mcp.mert.gg/preview/en/cold-start/" },
    ]);
    expect(await read("en", "cold-start")).toMatchObject({
      status: "draft", title: "Cold start", markdown: "First words", tags: ["edge"], featured: true, revision: 1,
      counterpart: { locale: "tr", slug: "soguk-baslangic", status: "draft" },
    });
    expect(await read("tr", "soguk-baslangic")).toMatchObject({ featured: false, tags: ["edge"] });
  });

  it("creates both or none", async () => {
    const { isError, value } = await use("create_draft", { tr, en: { ...en, slug: "sample-post" } });
    expect(isError).toBe(true);
    expect(value).toContain("en/sample-post");
    expect((await use("get_post", { locale: "tr", slug: tr.slug })).isError).toBe(true);
  });

  it("creates one language, and links it to a draft that is already there", async () => {
    const alone = (await use("create_draft", { en })).value;
    expect(alone.reminder).toContain("tr");
    const { value } = await use("create_draft", { tr, counterpart: "cold-start" });
    expect(value.posts).toHaveLength(1);
    expect(value.reminder).toContain("en/cold-start (draft, revision 2)");
    expect((await read("en", "cold-start")).counterpart).toMatchObject({ slug: "soguk-baslangic" });
    expect((await use("create_draft", {})).isError).toBe(true);
    expect((await use("create_draft", { tr, en, counterpart: "cold-start" })).isError).toBe(true);
  });

  it("leaves the counterpart alone when the new draft is refused", async () => {
    await use("create_draft", { en });
    expect((await use("create_draft", { tr: { ...tr, slug: "ornek-yazi" }, counterpart: "cold-start" })).isError).toBe(true);
    expect(await read("en", "cold-start")).toMatchObject({ revision: 1, translationKey: null });
  });

  it("does not link to a post that has a counterpart, is not there, or would change for readers", async () => {
    expect((await use("create_draft", { tr, counterpart: "sample-post" })).value).toContain("tr/ornek-yazi");
    expect((await use("create_draft", { tr, counterpart: "nope" })).value).toContain("no post en/nope");
    await services.db.prepare("UPDATE posts SET translation_key = NULL WHERE slug = 'sample-post'").all();
    expect((await use("create_draft", { tr, counterpart: "sample-post" })).value).toContain("is published");
    expect((await read("en", "sample-post")).revision).toBe(1);
  });

  it("edits only what is named, and reminds about the counterpart", async () => {
    await use("create_draft", { tr, en });
    const { value } = await use("edit_draft", { locale: "en", slug: "cold-start", revision: 1, changes: { title: "Warm start" } });
    expect(value).toMatchObject({ posts: [{ slug: "cold-start", revision: 2 }], reminder: expect.stringContaining("tr/soguk-baslangic (draft, revision 1)") });
    expect(await read("en", "cold-start")).toMatchObject({ title: "Warm start", markdown: "First words" });
  });

  it("replaces parts of the text, each found exactly once", async () => {
    await use("create_draft", { en: { ...en, markdown: "One two. Three two." } });
    const edit = (changes: object) => use("edit_draft", { locale: "en", slug: "cold-start", revision: 1, changes });
    expect((await edit({ replacements: [{ find: "two", replaceWith: "2" }] })).value).toContain("is there 2 times");
    expect((await edit({ replacements: [{ find: "", replaceWith: "2" }] })).value).toContain("is there 0 times");
    expect((await edit({ replacements: [], markdown: "X" })).value).toContain("not both");
    const replacements = [{ find: "One two", replaceWith: "1 $& 2" }, { find: "Three", replaceWith: "3" }];
    expect((await edit({ replacements })).value).toMatchObject({ posts: [{ revision: 2 }] });
    expect((await read("en", "cold-start")).markdown).toBe("1 $& 2. 3 two.");
  });

  it("moves a draft to a better address, and unlinks and links again", async () => {
    await use("create_draft", { tr, en });
    const edit = (slug: string, revision: number, changes: object) => use("edit_draft", { locale: "en", slug, revision, changes });
    const moved = (await edit("cold-start", 1, { slug: "warm-start", counterpart: null })).value;
    expect(moved.posts[0].preview).toBe("https://mcp.mert.gg/preview/en/warm-start/");
    expect(await read("en", "warm-start")).toMatchObject({ counterpart: null });
    await edit("warm-start", 2, { counterpart: "soguk-baslangic" });
    expect((await read("en", "warm-start")).counterpart).toMatchObject({ slug: "soguk-baslangic" });
  });

  it("refuses to edit a published post, an old revision, a missing post and an unknown field", async () => {
    await use("create_draft", { en });
    const edit = (slug: string, changes: object, revision = 1) => use("edit_draft", { locale: "en", slug, revision, changes });
    expect((await edit("sample-post", { title: "X" })).value).toContain("is published");
    expect((await edit("nope", { title: "X" })).value).toContain("no post en/nope");
    expect((await edit("cold-start", { status: "published" })).isError).toBe(true);
    expect((await edit("cold-start", {})).value).toContain("changes nothing");
    await edit("cold-start", { title: "First" });
    expect((await edit("cold-start", { title: "Second" })).value).toContain("changed in the meantime");
    expect((await read("en", "cold-start")).title).toBe("First");
  });

  it("moves the revised date of a post that was published before, except for a typo", async () => {
    const id = (await services.db.prepare("SELECT id FROM posts WHERE slug = 'sample-post'").first<number>("id"))!;
    await (await services.loadSaver()).change({ id, revision: 1 }, { status: "draft" }, { revised: false });
    const edit = (revision: number, title: string, typo?: boolean) =>
      use("edit_draft", { locale: "en", slug: "sample-post", revision, changes: { title }, typo });
    await edit(2, "Typo", true);
    expect((await read("en", "sample-post")).revisedAt).toBeNull();
    await edit(3, "Something else");
    expect((await read("en", "sample-post")).revisedAt).not.toBeNull();
  });

  it("adds a tag that a draft can then use, once", async () => {
    expect((await use("create_draft", { en, tags: ["databases"] })).value).toContain("en/cold-start: tag");
    const tag = { slug: "databases", tr: "Veritabanları", en: "Databases" };
    expect((await use("add_tag", tag)).value).toEqual(tag);
    expect((await use("list_tags")).value).toContainEqual({ ...tag, posts: 0 });
    expect((await use("create_draft", { en, tags: ["databases"] })).isError).toBeFalsy();
    expect((await use("add_tag", { ...tag, en: "Other" })).value).toContain("already a tag databases");
    expect((await use("add_tag", { ...tag, slug: "Not good" })).isError).toBe(true);
    expect((await use("add_tag", { ...tag, slug: "blank", tr: " " })).isError).toBe(true);
    expect((await use("list_tags")).value).toHaveLength(4);
  });
});

describe("changing what readers see", () => {
  beforeEach(async () => {
    services = await sampleServices();
  });

  it("publishes a draft in two steps", async () => {
    const post = { locale: "en", slug: "sample-draft" };
    const { value } = await use("propose_post_change", { ...post, revision: 1, changes: { status: "published" } });
    expect(value).toMatchObject({
      difference: { status: { from: "draft", to: "published" } },
      preview: "https://mcp.mert.gg/preview/en/sample-draft/",
      reminder: "en/sample-draft has no counterpart in tr.",
    });
    expect((await use("get_post", post)).value).toMatchObject({ status: "draft", revision: 1 });
    expect((await use("apply_proposal", { proposal: value.proposal })).value).toMatchObject({
      status: "published", revision: 2, address: "https://mert.gg/en/blog/sample-draft/", shareImage: "done", pageCache: "done",
    });
    expect((await use("get_post", post)).value).toMatchObject({ status: "published", revision: 2 });
    expect(await use("apply_proposal", { proposal: value.proposal })).toMatchObject({ isError: true, value: expect.stringContaining("already applied") });
  });

  it("lists the previous copies of one thing", async () => {
    const { value } = await use("propose_tag_names", { slug: "edge", en: "The edge" });
    await use("apply_proposal", { proposal: value.proposal });
    expect((await use("list_previous_copies", { tag: "edge" })).value).toMatchObject([{ tr: "Edge", en: "Edge", thenChanged: ["en"] }]);
    expect((await use("list_previous_copies", { post: { locale: "en", slug: "sample-post" } })).value).toEqual([]);
    expect((await use("list_previous_copies", {})).value).toContain("Give one of");
    expect((await use("propose_return", { copy: 99 })).value).toContain("no previous copy 99");
  });
});

describe("preview", () => {
  const open = async (path: string, { headers = {}, method = "GET" }: { headers?: Record<string, string>; method?: string } = {}) =>
    send(new Request(`https://mcp.mert.gg${path}`, { method, headers }));

  it("is the site's own page, never cached", async () => {
    const response = await open("/preview/en/sample-draft/", { headers: { "Cf-Access-Jwt-Assertion": await identity() } });
    expect(await response.text()).toBe("Site: https://mcp.mert.gg/en/blog/sample-draft/");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Cloudflare-CDN-Cache-Control")).toBe("no-store");
    expect(response.headers.get("Cache-Tag")).toBeNull();
  });

  it("needs the sign-in, and shows nothing but posts", async () => {
    vi.mocked(services.site).mockClear();
    const headers = { "Cf-Access-Jwt-Assertion": await identity() };
    expect((await open("/preview/en/sample-draft/")).status).toBe(403);
    for (const path of ["/en/blog/sample-draft/", "/preview/en/", "/preview/de/sample-draft/", "/tr/blog/?a=b"]) {
      const response = await open(path, { headers });
      expect([response.status, response.headers.get("Location")]).toEqual([302, `https://mert.gg${path}`]);
    }
    expect((await open("/preview/en/sample-draft/", { headers, method: "POST" })).status).toBe(404);
    expect(services.site).not.toHaveBeenCalled();
  });
});
