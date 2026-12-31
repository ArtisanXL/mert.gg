import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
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

let env: { DB: D1Database };
beforeAll(async () => {
  env = { DB: await sampleDatabase() };
});

const send = (request: Request, settings = access) => handleMcp(request, env, { access: settings, keys, dev: false });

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

  it("only read", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_page", "get_post", "list_pages", "list_posts", "list_tags", "list_topics",
    ]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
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
