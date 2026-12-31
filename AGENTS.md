# mert.gg

One Astro app at the repo root. Older plans in `docs/superpowers/` describe it under `apps/web`, from before the workspace was dropped.

## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Cloudflare

The Worker is configured in `cloudflare.config.ts` and driven with `cf`. There is no Wrangler config; don't add one.

`cf d1` and `cf r2` commands act on the **live** database unless you pass `--local`. The scripts below are local unless they say `--remote`.

`pnpm go-live` is run by the owner on their own computer, signed in with `cf auth login`. It writes to the live database and deploys; it asks first, never deletes a post and never moves the mert.gg address. `pnpm go-live --local` rehearses it.

The site is deployed automatically from the `production` branch. Open pull requests against `main`; merging `main` into `production` is a release, so leave it to the owner.

## The author's name

The name and profile links of the author must not be in git, not even in a commit message or a picture. They come from `.env` (see `.env.example`), or from build variables where there is no `.env`, and the build writes them into the Worker. `pnpm run deploy` and `pnpm og --remote` stop when they are missing; don't call `cf deploy` directly.

## Content

The site reads everything from D1, and D1 is the source: posts and page text are not in git. Share images are in the R2 bucket `mert-gg-images` under the same path as their address, and not in git either. `content/` is ignored; never commit it. Export, edit, then import:

```
pnpm db:migrate        # once, and after adding a migration
pnpm content:export --remote   # owner only: the live content into content/
pnpm content:import    # after any change in content/
pnpm og                # after adding a post: draws its share image into local R2
```

`content:import` updates existing rows, so it is safe to run again. Without a `content/` folder it loads `sample-content/`, only locally. `--prune` also deletes posts that no longer have a file, so export right before using it with `--remote`; `--dry-run` only checks the files, `--remote` writes to the live database.

- `content/posts/{tr,en}/<slug>.md`: posts. `translationKey` links the two languages.
- `content/pages/{tr,en}/*.json`: text of the home, about, CV and colophon pages. Both languages need the same fields.
- `content/topics.json`, `content/tags.json`: topics and tag labels. A post can only use tags listed here.
- `content/drafts/`: not imported, so it exists only on that computer.
- `sample-content/`: made-up text with the same files and every page field. `src/lib/store.ts` takes its types from it.

In the Worker, save posts only through `src/lib/save-post.ts`. It keeps the previous copy, refuses a save based on an old revision, and holds the rules for dates and addresses. Tags, pages and topics have `save-tag.ts`, `save-page.ts` and `save-topic.ts` next to it.

The site shows drafts to any request on the MCP hostname, so `src/mcp/index.ts` hands it one only after the sign-in check and marks the answer as not to be cached.

Pages are cached for five minutes, so a live content change takes about that long to show.

## Agent skills

### Issue tracker

Issues and specs are tracked in this repo's GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, each named after its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
