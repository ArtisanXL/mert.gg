export const MCP_HOST = "mcp.mert.gg";

/** Only for `astro dev`, where there is no sign-in and the database is local. */
const DEV_HOST = "mcp.localhost";

/** Every other hostname gets the site, also the branch previews, which use the live database. */
export const isMcpHost = (hostname: string, dev: boolean): boolean =>
  hostname === MCP_HOST || (dev && hostname === DEV_HOST);

export const previewPath = (locale: string, slug: string) => `/${locale}/preview/${slug}/`;

const PREVIEW = /^\/(tr|en)\/preview\/[^/]+\/?$/;

/**
 * Whether a request is for the preview of a draft, on the only hostname that has
 * them. `src/worker.ts` lets such a request reach Astro only after the sign-in.
 */
export function isPreview(request: Request, dev: boolean = import.meta.env.DEV): boolean {
  const { hostname, pathname } = new URL(request.url);
  return isMcpHost(hostname, dev) && PREVIEW.test(pathname);
}
