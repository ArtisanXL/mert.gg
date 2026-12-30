/** Everything on the MCP hostname. Loaded only when a request arrives there. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { type AccessSettings, isSignedIn } from "./access.ts";
import { createServer } from "./server.ts";

/** The build puts the values in place of these, see `astro.config.mjs`. */
const ACCESS: AccessSettings = {
  teamDomain: process.env.ACCESS_TEAM_DOMAIN ?? "",
  audience: process.env.ACCESS_AUDIENCE ?? "",
};

/** The Worker's cache ignores the hostname, so nothing from here may be stored in it. */
function uncached(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", "no-store");
  return copy;
}

const refuse = (status: number, text: string) => uncached(new Response(text, { status }));

export async function handleMcp(
  request: Request,
  env: Pick<Env, "DB">,
  { access = ACCESS, keys, dev = import.meta.env.DEV }: { access?: AccessSettings; keys?: JWTVerifyGetKey; dev?: boolean } = {},
): Promise<Response> {
  if (!dev && !(await isSignedIn(request, access, keys))) return refuse(403, "Forbidden");
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== url.origin) return refuse(403, "Forbidden");
  if (url.pathname !== "/") return refuse(404, "Not found");
  return uncached(await createMcpHandler(() => createServer(env.DB)).fetch(request));
}
