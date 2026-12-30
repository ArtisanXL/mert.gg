# Sign-in uses Cloudflare's OAuth library and one password

The Claude app and Claude Code both connect with OAuth, and only the owner may get in. We use `@cloudflare/workers-oauth-provider` for the protocol and write only the consent page, which asks for one password made for this server. The owner's other MCP servers use hand-written OAuth; copying it would avoid a dependency and a KV namespace, but this is security code the owner would have to keep up with alone.

## Considered options

- **Copying the hand-written OAuth.** Proven with Claude, but every change in the MCP sign-in rules becomes the owner's work.
- **Cloudflare Access.** No password to keep, but another service to set up.
