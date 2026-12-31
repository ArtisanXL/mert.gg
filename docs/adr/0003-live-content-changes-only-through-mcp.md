# Live content changes only through the MCP server

Importing files into the live database overwrote whatever was there, so it would undo edits made through Claude. We remove the live import instead of teaching it to detect conflicts, which leaves one way to change posts, pages, topics and tags. The Worker therefore has to produce post HTML and share images itself, work that used to happen on the owner's computer. Files can still be exported as a backup, and the sample content can still be loaded into a local database.

## Consequences

- If the MCP server is down, content cannot be edited until it is fixed.
- The live import is removed last, once editing through Claude works on the live site.
- A change to code highlighting or to the share image design needs a refresh of all posts, which is an MCP tool.
- This stands on the Worker starting within Cloudflare's one second limit with the renderers in it. That is not measured yet and is the first thing to build.
