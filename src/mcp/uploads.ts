/** The page where the owner uploads pictures, and the links that open it. */
import { MAX_BYTES, type Pictures } from "~/lib/pictures";
import { SaveRefused } from "~/lib/save-post";
import { decodedName } from "./fetch-picture.ts";
import page from "./upload-page.html?raw";

const LASTS_MINUTES = 60;

/** Also for paths with no token, so that none of them is passed on to the site. */
export const isUploadPath = (pathname: string): boolean => /^\/upload(\/|$)/.test(pathname);

/** Empty when there is none. */
const tokenIn = (pathname: string): string => /^\/upload\/([^/]+)\/?$/.exec(pathname)?.[1] ?? "";

const expiry = (createdAt: string) => new Date(new Date(createdAt).valueOf() + LASTS_MINUTES * 60_000);

const createdAt = (db: D1Database, token: string) =>
  db.prepare("SELECT created_at FROM upload_links WHERE token = ?1").bind(token).first<string>("created_at");

export async function createUploadLink(db: D1Database, { origin, now }: { origin: string; now: () => Date }) {
  const token = crypto.randomUUID();
  const time = now().toISOString();
  await db.prepare("INSERT INTO upload_links (token, created_at) VALUES (?1, ?2)").bind(token, time).run();
  return { address: `${origin}/upload/${token}/`, expires: expiry(time).toISOString() };
}

function showPage(expires: Date): Response {
  const nonce = crypto.randomUUID();
  const values: Record<string, string> = { nonce, expires: expires.toISOString(), maxBytes: String(MAX_BYTES) };
  return new Response(page.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Cross-Origin-Opener-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

/** The token of a link that was made before, expired or not. */
export async function findUploadToken(db: D1Database, address: string): Promise<string> {
  const token = tokenIn(URL.parse(address)?.pathname ?? "");
  if ((await createdAt(db, token)) === null) {
    throw new SaveRefused("missing", "There is no such upload link. Give the whole address from create_upload_link.");
  }
  return token;
}

/** The token is what stops a script in a previewed draft, which is on this hostname too. This stops every other site. */
function isFromHere({ headers }: Request, origin: string): boolean {
  const site = headers.get("Sec-Fetch-Site");
  return site === null ? headers.get("Origin") === origin : site === "same-origin";
}

async function storeFile(request: Request, uploadToken: string, pictures: Pictures): Promise<Response> {
  const fileName = decodedName(request.headers.get("X-File-Name") ?? "");
  try {
    return Response.json(await pictures.add(request.body, { fileName, uploadToken }), { status: 201 });
  } catch (error) {
    if (error instanceof SaveRefused) return new Response(error.message, { status: 422 });
    throw error;
  }
}

/** Answers a request for a path that `isUploadPath` accepts. Ask only after the sign-in check. */
export async function answerUpload(
  request: Request,
  { db, pictures, now }: { db: D1Database; pictures: Pictures; now: () => Date },
): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  const token = tokenIn(pathname);
  const created = await createdAt(db, token);
  if (created === null) return new Response("There is no such upload link. Ask Claude for a new one.", { status: 404 });
  const expires = expiry(created);
  if (now() >= expires) return new Response("This upload link has expired. Ask Claude for a new one.", { status: 410 });
  if (["GET", "HEAD"].includes(request.method)) return showPage(expires);
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD, POST" } });
  if (!isFromHere(request, origin)) return new Response("Forbidden", { status: 403 });
  return storeFile(request, token, pictures);
}
