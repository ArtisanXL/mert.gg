/** Everything on the MCP hostname. Loaded only when a request arrives there. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { type AccessSettings, isSignedIn } from "./access.ts";
import { SITE } from "~/consts";
import { isPicturePath } from "~/lib/picture-use";
import type { Pictures } from "~/lib/pictures";
import type { PostSaver } from "~/lib/save-post";
import type { FetchElsewhere } from "./fetch-picture.ts";
import { isOutdated, toPreview } from "./preview.ts";
import { createServer } from "./server.ts";
import { answerUpload, isUploadPath } from "./uploads.ts";

/** The build puts the values in place of these, see `astro.config.mjs`. */
const ACCESS: AccessSettings = {
  teamDomain: process.env.ACCESS_TEAM_DOMAIN ?? "",
  audience: process.env.ACCESS_AUDIENCE ?? "",
};

export interface McpServices {
  db: D1Database;
  /** Loaded on the first save, because it brings the renderers. */
  loadSaver: () => Promise<PostSaver>;
  /** The site. It shows drafts to a request on this hostname, so it only gets one after the sign-in check. */
  site: (request: Request) => Promise<Response>;
  pictures: Pictures;
  fetchElsewhere: FetchElsewhere;
  now: () => Date;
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
 * previewed draft would otherwise use them with the owner's sign-in. `Origin` is
 * for browsers too old to send the other.
 *
 * The links in a preview lead to pages that are not here, so they go to the site.
 */
export async function handleMcp(
  request: Request,
  { site, ...services }: McpServices,
  { access = ACCESS, keys, dev = import.meta.env.DEV }: { access?: AccessSettings; keys?: JWTVerifyGetKey; dev?: boolean } = {},
): Promise<Response> {
  if (!dev && !(await isSignedIn(request, access, keys))) return refuse(403, "Forbidden");
  const url = new URL(request.url);
  const preview = toPreview(url);
  const reads = ["GET", "HEAD"].includes(request.method);
  if (reads && isPicturePath(url.pathname)) return uncached(await services.pictures.serve(request));
  if (isUploadPath(url.pathname)) return uncached(await answerUpload(request, services));
  if (preview && reads) {
    const response = await site(new Request(new URL(preview.path, url), request));
    if (!(await isOutdated(services.db, preview))) return uncached(response);
    await response.body?.cancel();
    return refuse(410, "The draft has changed since this preview was made. Ask Claude for a new one.");
  }
  if (url.pathname !== "/") {
    if (dev || request.method !== "GET") return refuse(404, "Not found");
    return uncached(Response.redirect(SITE.url + url.pathname + url.search, 302));
  }
  if (["Origin", "Sec-Fetch-Site"].some((name) => request.headers.has(name))) return refuse(403, "Forbidden");
  return uncached(await createMcpHandler(() => createServer({ ...services, origin: url.origin })).fetch(request));
}
