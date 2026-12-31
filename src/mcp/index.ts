/** Everything on the MCP hostname. Loaded only when a request arrives there. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { SITE } from "~/consts";
import type { PostSaver } from "~/lib/save-post";
import { type AccessSettings, isSignedIn } from "./access.ts";
import { isPreview } from "./host.ts";
import { createServer } from "./server.ts";

/** The build puts the values in place of these, see `astro.config.mjs`. */
const ACCESS: AccessSettings = {
  teamDomain: process.env.ACCESS_TEAM_DOMAIN ?? "",
  audience: process.env.ACCESS_AUDIENCE ?? "",
};

/**
 * The Worker's cache ignores the hostname, so nothing from here may be stored in
 * it. Astro's own cache headers would win over `Cache-Control`.
 */
function uncached(response: Response): Response {
  const copy = new Response(response.body, response);
  for (const name of ["Cloudflare-CDN-Cache-Control", "CDN-Cache-Control", "Cache-Tag"]) copy.headers.delete(name);
  copy.headers.set("Cache-Control", "no-store");
  return copy;
}

const refuse = (status: number, text: string) => uncached(new Response(text, { status }));

interface Options {
  /** Renders a page of the site, for the previews. */
  site: (request: Request) => Promise<Response>;
  access?: AccessSettings;
  keys?: JWTVerifyGetKey;
  dev?: boolean;
  /** Loaded on the first save, because it brings the renderers. */
  loadSaver?: () => Promise<PostSaver>;
}

/**
 * MCP is at `/`. It refuses every call with an `Origin`, which browsers send and
 * MCP clients don't: a preview shows HTML from a draft on this same origin, and a
 * script in it must not reach the tools.
 *
 * The links on a preview lead to pages that are not here, so other addresses go
 * to the site.
 */
export async function handleMcp(
  request: Request,
  env: Pick<Env, "DB" | "SHARE_IMAGES">,
  {
    site,
    access = ACCESS,
    keys,
    dev = import.meta.env.DEV,
    loadSaver = async () => (await import("../lib/save-post-worker.ts")).postSaver(env),
  }: Options,
): Promise<Response> {
  if (!dev && !(await isSignedIn(request, access, keys))) return refuse(403, "Forbidden");
  const { pathname, search, origin } = new URL(request.url);
  if (pathname === "/") {
    if (request.headers.has("Origin")) return refuse(403, "Forbidden");
    const server = () => createServer({ db: env.DB, loadSaver, origin });
    return uncached(await createMcpHandler(server).fetch(request));
  }
  if (request.method !== "GET") return refuse(404, "Not found");
  if (isPreview(request, dev)) return uncached(await site(request));
  return dev ? refuse(404, "Not found") : uncached(Response.redirect(SITE.url + pathname + search, 302));
}
