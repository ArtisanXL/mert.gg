# The MCP server runs in the site's own Worker

Claude edits posts through an MCP server at `https://mert.gg/mcp`, inside the same Worker as the Astro site, so there is one deployment to look after and the rendering, share image and cache code is shared. The price is that an MCP bug can affect the site, and that branch previews carry the same code with the live database. So the MCP code loads only when an MCP address is requested, and it answers only on `mert.gg`, never on `workers.dev`.

## Considered options

- **A separate Worker in the same repo.** Better isolation and nothing exposed on previews, but a second deployment and no direct way to clear the site's page cache.
- **Moving the site to TanStack Start.** Not needed: a small Astro test app already ran MCP and sign-in in one Worker, and every page would have to be rewritten.
