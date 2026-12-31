# mert.gg

[![CI](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml/badge.svg)](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml)

The source of [mert.gg](https://mert.gg), a personal blog in Turkish and English about Laravel, PHP and Cloudflare. It is an [Astro](https://astro.build) site that runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) and reads its posts and page text from [D1](https://developers.cloudflare.com/d1/), Cloudflare's SQLite database.

*Türkçe:* mert.gg'nin kaynak kodu. Hata bildirimi ya da düzeltme için Türkçe de yazabilirsin, ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) içinde.

## How it works

Posts and page text live in D1, not in this repository. To write or edit, the owner exports them to Markdown and JSON files in `content/`, a folder that git ignores, and imports them again. The import checks the files, renders the Markdown to HTML with highlighted code, and writes both to D1. The share image of each post is drawn on the owner's computer and kept in [R2](https://developers.cloudflare.com/r2/), Cloudflare's file storage. The Worker reads D1 and renders each page on request, and Cloudflare caches the result for five minutes.

So there are two separate ways to update the site: importing content changes what it says, deploying changes how it works.

Code changes go to `main` first. The site is deployed automatically from the `production` branch, so a change goes live when `main` is merged into `production`.

## Run it locally

You need Node.js 22.19 or newer and [pnpm](https://pnpm.io). No Cloudflare account is needed: the local site uses a local database, filled with the short sample in `sample-content/`.

```sh
git clone https://github.com/ArtisanXL/mert.gg.git
cd mert.gg
pnpm install
pnpm db:migrate
pnpm content:import
pnpm dev
```

The site is then at `http://localhost:4321`. It shows "mert.gg" as the author. To show a name and profile links, copy `.env.example` to `.env` and fill it in.

### The MCP server

`src/mcp/` lets Claude read the content (posts with their drafts, pages, topics and tags), write drafts and add tags. What readers see changes in two steps: one tool prepares a proposal and returns the difference, and `apply_proposal` makes the change after you have approved it. A proposal lasts one hour. Every change keeps a previous copy to return to. After a change to the code highlighting or to the share image design, ask Claude to refresh all posts. A draft opens at `/preview/<language>/<slug>/` on the same hostname, looking as it would on the site. On the live site it answers only at `https://mcp.mert.gg`, and only to the owner, who signs in through [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/).

While `pnpm dev` runs, it is at `http://mcp.localhost:4321/`, reads the local database and asks for no sign-in. To connect Claude Code:

```sh
claude mcp add --transport http mert-gg-local http://mcp.localhost:4321/
```

If the address isn't found, add `127.0.0.1 mcp.localhost` to the hosts file of your computer.

## Commands

| Command | What it does |
| :-- | :-- |
| `pnpm dev` | Run the site locally |
| `pnpm build` | Build the Worker |
| `pnpm preview` | Run the built Worker locally |
| `pnpm check` | Check types |
| `pnpm test` | Run the unit tests |
| `pnpm db:migrate` | Apply migrations to the local database |
| `pnpm content:import` | Load `content/` into the local database, or the sample if there is no `content/` |
| `pnpm content:export` | Write the local database to `content/` |
| `pnpm og` | Draw the share images that are missing, into local storage |

These work with the live site, and need `pnpm exec cf auth login` first. The last three also need `.env`.

| Command | What it does |
| :-- | :-- |
| `pnpm content:export --remote` | Write the live posts and page text to `content/` (`--force` replaces what is there) |
| `pnpm content:import --remote` | Load `content/` into the live database |
| `pnpm og --remote` | Draw the share images that the live site is missing (`--force` redraws all of them) |
| `pnpm run deploy` | Deploy the Worker by hand, from this computer |
| `pnpm go-live` | First launch on a new account: fill the live database, check it, deploy (`--local` rehearses) |

The author's name and profile links are built into the site. `.env` is not in git, so the automatic deploy needs the same three values (`AUTHOR_NAME`, `AUTHOR_TWITTER`, `AUTHOR_LINKEDIN`) as build variables. Without them the site shows "mert.gg" as the author and leaves the two links out. After changing a value, deploy again.

The MCP server needs two more build variables from the Access application in front of it: `ACCESS_TEAM_DOMAIN` and `ACCESS_AUDIENCE`. Without both it refuses every request.

## Write a post

Get the current content with `pnpm content:export --remote`. Then edit a file, or add `content/posts/tr/<slug>.md` or `content/posts/en/<slug>.md`. The file name becomes the address, so `content/posts/en/cold-start.md` is `/en/blog/cold-start/`.

```md
---
title: "Making peace with cold starts"
description: "One or two sentences for lists, search results and share cards."
pubDate: 2026-05-07
tags: ["edge", "performans"]
translationKey: "cold-start-peace"
---
```

| Field | Required | Meaning |
| :-- | :-- | :-- |
| `title`, `description`, `pubDate` | Yes | |
| `updatedDate` | No | Date of the last real change |
| `tags` | No | Slugs from `content/tags.json` |
| `translationKey` | No | The same value on the Turkish and English versions links them |
| `featured` | No | Shows the post as featured on the home page |
| `draft` | No | Keeps the post off the site |
| `image`, `canonical`, `noindex` | No | Own share image, original address, hide from search engines |

Then run `pnpm content:import` to see it locally and `pnpm og` to draw its share image. `pnpm content:import --remote` and `pnpm og --remote` publish them, with no deploy needed.

D1 holds the only published copy, so keep your own backup of `content/` if you want one.

## Where things are

```
sample-content/ Example posts and page text for a local site
migrations/     D1 schema
public/         Icons, served as they are
scripts/        Content import and export, share images, first launch
src/            The Astro site: pages, layouts, components, texts in both languages
src/mcp/        The MCP server: sign-in check and the tools Claude uses
docs/           Design notes and guides for coding agents
cloudflare.config.ts    Worker name, address, database and image bucket
```

To run your own copy, create a bucket for the share images with `pnpm exec cf r2 buckets create --name <name>`. Then replace the database id, bucket name and address in `cloudflare.config.ts`, the database id in the `db:migrate` script, and the details in `src/consts.ts` and `.env`.

## Contributing

Corrections and bug reports are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and report security problems as [SECURITY.md](SECURITY.md) describes.

## License

The code is [MIT licensed](LICENSE). The posts on [mert.gg](https://mert.gg) are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): share and adapt them, as long as you credit mert.gg and link to the post.
