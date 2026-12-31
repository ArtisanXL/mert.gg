export const MCP_HOST = "mcp.mert.gg";

/** Only for `astro dev`, where there is no sign-in and the database is local. */
const DEV_HOST = "mcp.localhost";

/** Every other hostname gets the site, also the branch previews, which use the live database. */
export const isMcpHost = (hostname: string, dev: boolean): boolean =>
  hostname === MCP_HOST || (dev && hostname === DEV_HOST);

/** The public addresses that Cloudflare gives to versions and branches of this Worker, which is called `web`. */
const PREVIEW_HOST = /^(?:[^.]+-)?web\.[^.]+\.workers\.dev$/;

/** Hostnames of this Worker that are not meant for readers. */
export function isHiddenHost(hostname: string): boolean {
  const name = hostname.replace(/\.$/, "");
  return name === MCP_HOST || PREVIEW_HOST.test(name);
}
