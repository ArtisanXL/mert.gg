import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createPostSaver } from "~/lib/save-post";
import { createStore } from "~/lib/store";
import { handleMcp } from "./index.ts";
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

let env: Pick<Env, "DB" | "SHARE_IMAGES">;
const site = vi.fn(async (request: Request) =>
  new Response(`page ${new URL(request.url).pathname}`, {
    headers: { "Cloudflare-CDN-Cache-Control": "public, max-age=300", "Cache-Tag": "a" },
  }),
);
beforeAll(async () => {
  env = { DB: await sampleDatabase(), SHARE_IMAGES: {} as R2Bucket };
});
const loadSaver = async () =>
  createPostSaver({
    db: env.DB, images: env.SHARE_IMAGES, render: async (markdown) => `<p>${markdown}</p>`,
    draw: async () => { throw new Error("A draft has no share image"); },
    clearPages: async () => { throw new Error("Readers don't see drafts"); },
  });

const send = (request: Request, settings = access) => handleMcp(request, env, { site, loadSaver, access: settings, keys, dev: false });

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
      "a page on this hostname": { ...(await signedIn()), Origin: "https://mcp.mert.gg" },
      "another website": { ...(await signedIn()), Origin: "https://example.com" },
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

  it("shows previews only to the owner, and never lets them be cached", async () => {
    const open = (path: string, headers = {}) => send(new Request(`https://mcp.mert.gg${path}`, { headers }));
    expect((await open("/en/preview/sample-draft/")).status).toBe(403);
    expect(site).not.toHaveBeenCalled();
    const response = await open("/en/preview/sample-draft/", await signedIn());
    expect(await response.text()).toBe("page /en/preview/sample-draft/");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.has("Cloudflare-CDN-Cache-Control")).toBe(false);
    expect(response.headers.has("Cache-Tag")).toBe(false);
  });

  it("sends other addresses to the site instead of showing it", async () => {
    site.mockClear();
    const response = await send(new Request("https://mcp.mert.gg/en/blog/?a=b", { headers: await signedIn() }));
    expect([response.status, response.headers.get("Location")]).toEqual([302, "https://mert.gg/en/blog/?a=b"]);
    expect(site).not.toHaveBeenCalled();
  });

  it("has nothing at other addresses", async () => {
    expect((await call(await signedIn(), { path: "/en/" })).status).toBe(404);
  });
});

describe("tools", () => {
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
    return { isError, value: JSON.parse(first!.text) };
  }

  it("say which of them only read, and that none of them destroys anything", async () => {
    const { tools } = await client.listTools();
    const names = (reads: boolean) =>
      tools.filter((tool) => tool.annotations?.readOnlyHint === reads).map((tool) => tool.name).sort();
    expect(names(true)).toEqual(["get_page", "get_post", "list_pages", "list_posts", "list_tags", "list_topics"]);
    expect(names(false)).toEqual(["add_tag", "create_draft", "edit_draft"]);
    for (const tool of tools) if (!tool.annotations?.readOnlyHint) expect(tool.annotations?.destructiveHint).toBe(false);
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

  const text = (slug: string) => ({ slug, title: `Title of ${slug}`, description: "About it", markdown: "One two. Three four." });

  it("write a post in both languages as counterparts, unseen by readers", async () => {
    const { value } = await use("create_draft", { tr: text("ikili"), en: { ...text("pair"), tags: ["edge"] } });
    expect(value).toEqual({
      drafts: [
        { locale: "tr", slug: "ikili", revision: 1, preview: "https://mcp.mert.gg/tr/preview/ikili/" },
        { locale: "en", slug: "pair", revision: 1, preview: "https://mcp.mert.gg/en/preview/pair/" },
      ],
    });
    expect((await use("get_post", { locale: "en", slug: "pair" })).value).toMatchObject({
      status: "draft", tags: ["edge"], publishedAt: null, counterpart: { locale: "tr", slug: "ikili" },
    });
    const store = createStore(env.DB);
    for (const locale of ["tr", "en"] as const) {
      expect((await store.posts(locale)).map((post) => post.slug)).toEqual([locale === "tr" ? "ornek-yazi" : "sample-post"]);
    }
    expect(await store.draft("en", "pair")).toMatchObject({ title: "Title of pair" });
    expect(await store.draft("en", "sample-post")).toBeUndefined();
  });

  it("link a draft in one language to an existing post", async () => {
    const alone = await use("create_draft", { en: text("alone") });
    expect(alone.value.reminder).toBe("There is no counterpart in Turkish yet.");
    const linked = await use("create_draft", { tr: text("yalniz"), counterpartSlug: "alone" });
    expect(linked.isError).toBeFalsy();
    expect((await use("get_post", { locale: "en", slug: "alone" })).value).toMatchObject({ revision: 2, counterpart: { slug: "yalniz" } });
    expect((await use("create_draft", { tr: text("ikinci"), counterpartSlug: "alone" })).value).toContain("is also on tr/yalniz");
    expect((await use("create_draft", { tr: text("ucuncu"), counterpartSlug: "nope" })).value).toContain("There is no post en/nope");
  });

  it("edit a draft, and remind about its counterpart", async () => {
    await use("create_draft", { tr: text("duzenle"), en: text("edit-me") });
    const edited = await use("edit_draft", {
      locale: "en", slug: "edit-me", revision: 1, newSlug: "edited",
      replacements: [{ find: "One", replaceWith: "1" }, { find: "four", replaceWith: "4" }],
    });
    expect(edited.value).toMatchObject({ slug: "edited", revision: 2, preview: "https://mcp.mert.gg/en/preview/edited/" });
    expect(edited.value.reminder).toContain("tr/duzenle (draft) was not changed");
    expect((await use("get_post", { locale: "en", slug: "edited" })).value).toMatchObject({
      markdown: "1 two. Three 4.", title: "Title of edit-me",
    });

    const edit = (input: object) => use("edit_draft", { locale: "en", slug: "edited", revision: 2, ...input });
    expect((await edit({ revision: 1, title: "X" })).value).toContain("changed in the meantime");
    expect((await edit({ replacements: [{ find: "e", replaceWith: "" }] })).value).toContain("exactly once");
    expect((await edit({ replacements: [], markdown: "X" })).value).toContain("not both");
    const unlinked = await edit({ counterpartSlug: null });
    expect(unlinked.value.reminder).toBe("There is no counterpart in Turkish yet.");
  });

  it("refuse to edit what readers see", async () => {
    const before = (await use("get_post", { locale: "en", slug: "sample-post" })).value;
    const refused = await use("edit_draft", { locale: "en", slug: "sample-post", revision: before.revision, title: "X" });
    expect(refused).toMatchObject({ isError: true, value: expect.stringContaining("is published") });
    expect((await use("get_post", { locale: "en", slug: "sample-post" })).value).toEqual(before);
  });

  it("add a tag once", async () => {
    const tag = { slug: "new-tag", tr: "Yeni", en: "New" };
    expect((await use("add_tag", tag)).value).toEqual(tag);
    expect((await use("add_tag", tag)).value).toContain("already a tag");
    expect((await use("add_tag", { ...tag, slug: "Not good" })).isError).toBe(true);
    expect((await use("list_tags")).value).toContainEqual({ ...tag, posts: 0 });
  });
});
