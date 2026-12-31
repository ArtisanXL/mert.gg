/** Everything on the MCP hostname. Loaded only when a request arrives there. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { type AccessSettings, isSignedIn } from "./access.ts";
import type { PostSaver } from "~/lib/save-post";
import { previewedPath } from "./preview.ts";
import { createServer } from "./server.ts";

/** The build puts the values in place of these, see `astro.config.mjs`. */
const ACCESS: AccessSettings = {
  teamDomain: process.env.ACCESS_TEAM_DOMAIN ?? "",
  audience: process.env.ACCESS_AUDIENCE ?? "",
};

export interface McpServices {
  db: D1Database;
  saver: PostSaver;
  /** The site. It shows drafts to a request on this hostname, so it only gets one after the sign-in check. */
  site: (request: Request) => Promise<Response>;
}

/** The Worker's cache ignores the hostname, so nothing from here may be stored in it. The site's pages ask for the opposite. */
function uncached(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", "no-store");
  copy.headers.set("Cloudflare-CDN-Cache-Control", "no-store");
  copy.headers.delete("Cache-Tag");
  return copy;
}

const refuse = (status: number, text: string) => uncached(new Response(text, { status }));

/**
 * Browsers name the site a request comes from in `Sec-Fetch-Site`, and a page
 * can't leave it out. The tools refuse those requests, because a script in a
 * previewed draft would otherwise use them with the owner's sign-in.
 */
export async function handleMcp(
  request: Request,
  { db, saver, site }: McpServices,
  { access = ACCESS, keys, dev = import.meta.env.DEV }: { access?: AccessSettings; keys?: JWTVerifyGetKey; dev?: boolean } = {},
): Promise<Response> {
  if (!dev && !(await isSignedIn(request, access, keys))) return refuse(403, "Forbidden");
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== url.origin) return refuse(403, "Forbidden");
  const previewed = previewedPath(url.pathname);
  if (previewed && ["GET", "HEAD"].includes(request.method)) {
    return uncached(await site(new Request(new URL(previewed, url), request)));
  }
  if (url.pathname !== "/") return refuse(404, "Not found");
  if (request.headers.has("Sec-Fetch-Site")) return refuse(403, "Forbidden");
  return uncached(await createMcpHandler(() => createServer({ db, saver, origin: url.origin })).fetch(request));
}
