export const MCP_HOST = "mcp.mert.gg";

/** Only for `astro dev`, where there is no sign-in and the database is local. */
const DEV_HOST = "mcp.localhost";

/** Every other hostname gets the site, also the branch previews, which use the live database. */
export const isMcpHost = (hostname: string, dev: boolean): boolean =>
  hostname === MCP_HOST || (dev && hostname === DEV_HOST);
