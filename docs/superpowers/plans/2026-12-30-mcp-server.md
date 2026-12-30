# MCP server for mert.gg: plan

**Status:** plan only. Nothing here is built or deployed.

**Goal:** the owner edits posts by talking to Claude, from the Claude app or Claude Code, without running a command.

**In short:** an MCP server at `https://mert.gg/mcp`, in the site's own Worker, behind a password. Claude writes drafts freely. Anything readers can see changes in two steps: Claude shows the difference, then applies it after the owner agrees.

Words are used as in [`GLOSSARY.md`](../../../GLOSSARY.md). The reasons behind the three big choices are in [`docs/adr/`](../../adr/).

## What was decided

The owner agreed to all of these on 30 December 2026.

| Subject | Decision |
| --- | --- |
| Who | Only the owner. Readers' tools keep using `llms.txt`. |
| From where | The Claude app and Claude Code, both through a sign-in page. |
| Where it runs | The site's own Worker ([ADR 0001](../../adr/0001-mcp-in-the-site-worker.md)). |
| Branch previews | MCP answers only on `mert.gg` and is closed on `workers.dev`. |
| Sign-in | A new password for this server only, with Cloudflare's OAuth library ([ADR 0002](../../adr/0002-cloudflare-oauth-library.md)). |
| Can change | Posts and tags. Pages and topics are read-only. |
| New post | Saved as a draft. Publishing is a separate step. |
| Published post | The difference is shown first, and applied after the owner agrees. |
| Deleting | Not possible. A post can only go back to being a draft. |
| Going back | Every save keeps the previous copy. |
| Languages | A new post is drafted in both. One can be published alone, and editing one gives a reminder about the other. |
| Address | Fixed once a post has been published. |
| Revised date | Moves when the content changes, not for a typo. The difference shows which one it is. |
| Share image | The site draws it on publishing, and again when the title or a tag changes. |
| Draft preview | A secret link that works for 24 hours. Anyone who has it can open it. |
| `content:import` | Stops when a post changed after it was exported. |
| Workers plan | Paid, so the 10 ms CPU limit of the free plan does not apply. |

### Defaults nobody was asked about

Chosen while writing this plan. Each is easy to change before the work starts.

- The address is `https://mert.gg/mcp`.
- Tags cannot be deleted either.
- Access lasts one hour and renews itself. After 90 days without use the owner signs in again. Changing the password ends every session.
- Five wrong passwords from one address close the sign-in page to it for 15 minutes.
- A proposal can be applied once, within one hour, and only if the post has not changed since.
- Previous copies are kept without a limit.
- Pictures inside posts are left out of the first version. No post has one today.

## What Claude can do

| Tool | What it does | Seen by readers |
| --- | --- | --- |
| `list_posts`, `get_post` | Posts in both languages, drafts included | No |
| `list_tags`, `list_topics`, `get_page` | Reading only | No |
| `list_previous_copies`, `get_previous_copy` | What a post said before, as a difference | No |
| `create_draft` | A new post in one or both languages | No |
| `update_draft` | Edits a draft, its address too if it was never published | No |
| `create_tag` | A new tag with a name in both languages | No |
| `create_preview_link` | The 24 hour link of a draft | Only with the link |
| `propose_post_change` | Publish, edit, take back to draft, or return to a previous copy. Changes nothing, returns the difference | No |
| `propose_tag_names` | New names for a tag that is in use. Changes nothing, returns the difference | No |
| `apply_change` | Makes one proposal real | **Yes** |

`apply_change` is marked as destructive and the reading tools as read-only, so that Claude can ask before the one that matters. The server makes sure that a difference was produced and that nothing changed since. It cannot know that the owner really read it: that part depends on Claude and on the owner's permission setting for this tool, which should stay on "ask".

## How it fits into the site

```
mert.gg request
  ├─ host is mert.gg and path is an MCP or sign-in address → MCP code, loaded on demand
  │    /mcp, /authorize, /oauth/*, /.well-known/oauth-*
  └─ everything else, on any host → Astro, as today
```

- `cloudflare.config.ts` gets a new entrypoint, `src/worker.ts`, that makes this choice and otherwise calls Astro's own handler.
- `src/worker.ts` loads `src/mcp/` with a dynamic `import()`. An error there returns a 500 for the MCP address and leaves the pages alone.
- `astro dev` answers 404 for addresses without a trailing slash, so MCP is tried with the built Worker, not the dev server.

### Database

One additive migration, `0003_mcp.sql`. The site that is live today keeps working after it.

| Change | Why |
| --- | --- |
| `posts.revision` (whole number, goes up on each save) | Notices that a post changed in the meantime. `updated_at` only counts seconds. |
| `posts.first_published_at` | Fixes the address. Filled for posts that are published now. |
| `post_copies` | Previous copies: every field of the post, its tags, when, and saved by whom (`mcp` or `import`). |
| `proposals` | The proposed change, the revision it was made for, expiry, applied or not. |
| `preview_links` | Hash of the secret, the post, expiry. |
| `sign_in_attempts` | Wrong passwords per address. |

A save is one D1 batch: keep the previous copy, write the post only if its revision still matches, write its tags. If the revision does not match, nothing is written.

### After a save

1. The Markdown is rendered to HTML before the save, with the same renderer as `content:import`. A rendering error stops the save.
2. The share image is drawn after the save. If that fails the save stands and Claude reports it; a new post then shows the site's general image.
3. The page cache is cleared for every page that shows posts, through one shared `posts` cache tag. Without this a change takes about five minutes to show. The share image has a one hour browser cache of its own, and social networks keep their copy for as long as they like.

### Sign-in

- Claude finds the server through the standard `/.well-known/` addresses. Both client ID documents and client registration are on, since Claude supports both.
- The page shows the name of the app that asks, where access will be sent, a warning when that is a program on the owner's computer, and a password box.
- `MCP_PASSWORD` is a Worker secret, at least 16 characters, compared in constant time. It is not one of the build variables.
- Sessions live in a new KV namespace, `OAUTH_KV`. Each holds a fingerprint of the password it was made with. Every request and every renewal compares it, which is how a new password ends old sessions.

## The work, in order

Each part is a pull request of its own that leaves the site working. Parts 1 to 3 change nothing a reader can see. Until `MCP_PASSWORD` is set, every MCP address answers 404. Once part 2 is in, the migration has to reach the live database before the code reaches `production`.

### 1. Prove it in this repo's own build

Do this first: the plan stands on it.

- [ ] Add `src/worker.ts`, the OAuth library and one read-only tool, `list_posts`.
- [ ] Add the renderer and the share image code to the Worker, behind that same dynamic import.
- [ ] Build with `pnpm build` and check: the Worker starts within Cloudflare's one second limit, its size is within the limit, and whether `nodejs_compat` is needed. If it is, check every page again with it on.
- [ ] Compare the HTML of every post and a few share images with what the scripts make.
- [ ] Check that `/mcp` and `/authorize` are 404 on any host but `mert.gg`, and there too while the password is not set.

**Stop here** and rethink ADR 0003 if the Worker does not start in time or the output differs.

### 2. One shared way to save a post

- [ ] Add the migration.
- [ ] Move the renderer, the field checks and the share image drawing from `scripts/lib/` to `src/lib/`, used by both the scripts and the Worker. The drawing needs the WebAssembly builds of Satori and resvg there.
- [ ] Write `src/lib/save-post.ts`: previous copy, revision check, address rule, revised date.
- [ ] Tests: two saves at once, address change after publishing, typo or content change, one language or two.

### 3. Make export and import safe next to Claude

- [ ] `content:export` writes each post's revision to `.content-revisions.json`, ignored by git and outside `content/`, because CI compares that folder with the sample.
- [ ] `content:import --remote` stops and lists the posts whose revision moved. It writes nothing until they are exported again.
- [ ] `--prune` also stops when the database has a post that the export did not, or it would delete a draft Claude made.
- [ ] Import keeps previous copies too, and leaves unchanged posts alone.
- [ ] Allow a draft without `pubDate`. Today the export writes `pubDate: null` for one and the import then refuses the file.

### 4. Drafts and the preview link

- [ ] `create_draft`, `update_draft`, `create_tag`, `create_preview_link` and the reading tools.
- [ ] The preview address renders the draft with the real post template. It is `noindex`, never cached, and works only on `mert.gg`.
- [ ] Tests: an expired link, a wrong link, a draft missing from lists, RSS, the sitemap and `llms.txt`.

### 5. Changing what readers see

- [ ] `propose_post_change`, `propose_tag_names`, `apply_change`.
- [ ] The `posts` cache tag and clearing it.
- [ ] Redraw share images on publishing and on a new title or tag, and for every post that uses a renamed tag.
- [ ] Tests: applying twice, applying late, applying after another save, returning to a previous copy.

### 6. Going live

The owner's steps, in this order:

1. Choose the password and save it as the `MCP_PASSWORD` secret of the `web` Worker.
2. Create the KV namespace, if the deployment does not do it by itself.
3. Apply the migration to the live database.
4. Merge `main` into `production`.
5. In the Claude app, add `https://mert.gg/mcp` as a custom connector and sign in.
6. In Claude Code: `claude mcp add --transport http mert-gg https://mert.gg/mcp`, then sign in with `/mcp`.
7. Try it with one draft: create, preview, publish, edit, take back.

To undo the code, go back to the previous deployment. The migration only adds, so the old code keeps working, and D1's own point-in-time restore stays the last resort because it takes the whole database back.

`README.md` and the Content section of `CLAUDE.md` change with parts 3 and 6.

## What is known and what is not

**Tried on a local Worker, outside this repo:**

- MCP and the password page next to a small Astro app: registration, sign-in, a refused wrong password and a tool that writes.
- The renderer: 42 of 42 posts from a backup gave the same HTML as today's scripts.
- The share image: three samples were byte for byte the same as today's.

**Read in the documentation, not tried:** token lifetimes, Claude Code's changing local port, clearing the cache by tag, KV created by the deployment.

**Not verified at all:**

- Anything in this repo's own code and build, or on the live site.
- A real connection from the Claude app or Claude Code.
- Start-up time with Shiki, Satori and resvg in the Worker. The renderer alone made a test Worker of about 12 MB.
- Whether `nodejs_compat` is needed, and what it changes for the pages.
- Whether branch previews get the password secret. The host check closes MCP there either way.

## Risks

- **The password is the only lock.** Whoever has it can change every post. Previous copies make that repairable, not harmless.
- **One Worker.** A build or start-up problem in the MCP code stops the whole release. CI has to catch it before `production`.
- **Branch previews use the live database.** That is already so today. MCP being closed there does not change what other code on a branch can do.
- **A preview link can be passed on.** It lasts 24 hours and shows one draft.
