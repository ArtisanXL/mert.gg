# Cloudflare Access handles sign-in to the MCP server

The Claude apps and Claude Code sign in with OAuth, and only the owner may get in. Cloudflare Access with Managed OAuth does this in front of the Worker, so the repo has no sign-in page, password or token storage, and the Worker only checks the signed identity Access adds to each request. The rule that names the owner lives in the Cloudflare account and not in git. Managed OAuth is in beta, which we accept because replacing it would not change the tools behind it.

## Considered options

- **GitHub sign-in with Cloudflare's OAuth library**: no beta feature, but we would own the consent page and session storage.
- **One password with the same library**: the same work, plus a secret that alone opens everything.
