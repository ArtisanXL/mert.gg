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

The site is deployed automatically from the `production` branch. Open pull requests against `main`; merging `main` into `production` is a release, so leave it to the owner. A new migration has to be on the live database before that.

## The author's name

The name and profile links of the author must not be in git, not even in a commit message or a picture. They come from `.env` (see `.env.example`), or from build variables where there is no `.env`, and the build writes them into the Worker. `pnpm run deploy` stops when they are missing; don't call `cf deploy` directly.

## Content

The site reads everything from D1, and D1 is the source: posts and page text are not in git. Share images are in the R2 bucket `mert-gg-images` under the same path as their address, and not in git either. Pictures that posts use are in the same bucket under `pictures/`, each with a row in D1. `content/` is ignored; never commit it.

The live content changes only through the MCP server in `src/mcp/`: Claude writes drafts and proposes changes, the owner approves them. The cron trigger publishes only what was approved there for a set time. No script writes to the live database. The scripts fill the local one, and make a backup:

```
pnpm db:migrate        # once, and after adding a migration
pnpm content:import    # content/ or the sample, into the local database
pnpm og                # draws missing share images into local R2
pnpm content:export --remote   # owner only: a backup of the live content in content/
```

`content:import` updates existing rows, so it is safe to run again. Without a `content/` folder it loads `sample-content/`. `--dry-run` only checks the files.

The backup holds posts with their first publish date, pages, topics, tags, pictures with their files, and deleted content of every kind. It leaves out pictures that are being deleted, upload links, schedules, proposals, other previous copies and share images. The files for pictures and deleted content are only there when there are any, and the sample has none. A new table that would be missed after losing the database has to be added to the export (`QUERIES` and `toFiles` in `scripts/lib/files.ts`, and the names that `scripts/export-content.ts` replaces) and to the import (`readContent` and `toStatements`).

- `content/posts/{tr,en}/<slug>.md`: posts. `translationKey` links the two languages.
- `content/pages/{tr,en}/*.json`: text of the home, about, CV and colophon pages. Both languages need the same fields.
- `content/topics.json`, `content/tags.json`: topics and tag labels. A post can only use tags listed here.
- `content/pictures.json`, `content/pictures/`: the pictures, as records and files. Every picture in the records needs its file.
- `content/deleted.json`: the list of deleted content, with what each item said. An import replaces the local list with it, or empties the list without this file, and gives posts and tags in it a negative id.
- `content/drafts/`: not imported, so it exists only on that computer.
- `sample-content/`: made-up text with the same files, except for pictures and deleted content, and every page field. `src/lib/store.ts` takes its types from it.

The MCP server accepts a page only with the fields of `sample-content/`. A new field can be filled in on the live site only after its release, so the page has to work without it until then.

In the Worker, save posts only through `src/lib/save-post.ts`. It keeps the previous copy, refuses a save based on an old revision, and holds the rules for dates and addresses. Tags, pages and topics have `save-tag.ts`, `save-page.ts` and `save-topic.ts` next to it.

Deleting a draft, topic or tag removes its rows and lists it in `deleted_content`, with the previous copy that brings it back (`src/lib/deleted-content.ts`, `src/mcp/deleting.ts`). An address that readers once saw stays reserved there for its post. Saving tags on a post or topic goes in a batch with `tagsExistStatement` (`src/lib/known-tags.ts`), because a tag can be deleted in between. Only bringing back a draft leaves out the tags that are gone, and names them.

The site shows drafts to any request on the MCP hostname, so `src/mcp/index.ts` hands it one only after the sign-in check and marks the answer as not to be cached.

Pictures get on the site only through `src/lib/pictures.ts`. It makes them a small, still WebP without metadata and gives them a random address. `fetch_picture` stores one at once, without a proposal, because no reader sees it before a post uses it. So does the upload page (`src/mcp/uploads.ts`), whose random token keeps out scripts in a previewed draft. Paths under `/upload` are answered on the MCP hostname and never passed on to the site.

A post or page can newly name only a picture that is stored, checked in the batch that saves it (`src/lib/picture-use.ts`). A return or a bring back may name one that is gone, and lists it. Deleting a picture marks its row, then removes the file, clears the cache and removes the row, so a deletion that failed halfway can go on.

A schedule (`src/lib/schedules.ts`) holds one or two drafts at the revision that the owner approved. A statement that raises the revision of a draft or deletes it goes in a batch with `removeSchedulesStatement`, placed before it. Every five minutes the cron trigger calls `publishScheduled` (`src/lib/publish-scheduled.ts`). The batch that publishes also marks the schedule as published, so two runs publish once. The schedule then stays until the share images are drawn and the cache is cleared. Builds for previews leave the trigger out, because Cloudflare refuses a preview with one.

Pages are cached for five minutes. A change through the MCP server clears that cache, so it shows at once. `src/worker.ts` is a `WorkerEntrypoint` class that clears it through `ctx.exports`: in a cron run a plain object reports success and clears nothing (#43).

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
