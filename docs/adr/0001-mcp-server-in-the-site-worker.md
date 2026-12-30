# The MCP server runs in the site's Worker, on its own hostname

Claude edits content through an MCP server at `mcp.mert.gg`, served by the same Worker as the site. One deployment stays enough, and a change can clear the site's page cache, which only the Worker that owns it can do. The price is that a fault in the MCP code can affect the site. It has its own hostname because Cloudflare documents the sign-in we use at the root of a hostname, not under a path such as `mert.gg/mcp`. It answers on no other hostname, branch previews included, because those use the live database.

## Considered options

- **A second Worker in this repo**: better isolation, but another deployment, and no direct way to clear the site's cache.
- **`mert.gg/mcp`**: no extra hostname, but sign-in under a path is not documented.
