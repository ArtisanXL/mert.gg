# mert.gg

[![CI](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml/badge.svg)](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml)

The source of [mert.gg](https://mert.gg), a personal blog in Turkish and English about Laravel, PHP and Cloudflare. It is an [Astro](https://astro.build) site that runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) and reads its posts and page text from [D1](https://developers.cloudflare.com/d1/), Cloudflare's SQLite database.

*Türkçe:* mert.gg'nin kaynak kodu. Hata bildirimi ya da düzeltme için Türkçe de yazabilirsin, ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) içinde.

## How it works

Posts and page text live in D1, not in this repository. The owner writes and edits them by talking to Claude, which is connected to the site's own MCP server. On every change the Worker checks the content, renders the Markdown to HTML with highlighted code, and writes both to D1. It also draws the share image of each post and keeps it in [R2](https://developers.cloudflare.com/r2/), Cloudflare's file storage. The Worker reads D1 and renders each page on request, and Cloudflare caches the result for five minutes or until the content changes.

So there are two separate ways to update the site: changing content through Claude changes what it says, deploying changes how it works.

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

`src/mcp/` lets Claude read the content (posts with their drafts, pages, topics and tags), write drafts and add tags. What readers see changes in two steps: one tool prepares a proposal and returns the difference, and `apply_proposal` makes the change after you have approved it. A proposal lasts one hour. Every change keeps a previous copy to return to; only a deleted picture is gone for good. `fetch_picture` copies a picture from an address to the site, made smaller by [Cloudflare Images](https://developers.cloudflare.com/images/) and without its metadata. `create_upload_link` gives an address, for one hour, where you can upload pictures from a phone or computer in the same way. `list_pictures` names the stored pictures, and `view_picture` shows one to Claude, so that it can describe it for readers who can't see it. The list says where each picture is used, and one that nothing uses can be deleted, after your approval. After a change to the code highlighting or to the share image design, ask Claude to refresh all posts. A proposal to publish shows everything readers would get, such as pictures, links to other sites and raw HTML, with a preview address that stops working when the draft changes. It also warns about likely mistakes, such as broken links, a missing counterpart or a picture without a description, but never stops you. A draft, or a draft and its counterpart, can also be approved now and published at a set time within a year: a cron trigger runs every five minutes, publishes exactly the text you approved, and tries again for an hour when something fails. Changing the draft takes its schedule away. A draft opens at `/preview/<language>/<slug>/` on the same hostname, looking as it would on the site. On the live site it answers only at `https://mcp.mert.gg`, and only to the owner, who signs in through [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/).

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

These work with the live site, and need `pnpm exec cf auth login` first. The second also needs `.env`.

| Command | What it does |
| :-- | :-- |
| `pnpm content:export --remote` | Back up the live posts, pages, topics, tags, pictures and deleted content to `content/` (`--force` replaces what is there) |
| `pnpm run deploy` | Deploy the Worker by hand, from this computer |

The author's name and profile links are built into the site. `.env` is not in git, so the automatic deploy needs the same three values (`AUTHOR_NAME`, `AUTHOR_TWITTER`, `AUTHOR_LINKEDIN`) as build variables. Without them the site shows "mert.gg" as the author and leaves the two links out. After changing a value, deploy again.

The MCP server needs two more build variables from the Access application in front of it: `ACCESS_TEAM_DOMAIN` and `ACCESS_AUDIENCE`. Without both it refuses every request.

## Write a post

The owner writes with Claude, connected to `https://mcp.mert.gg`. Ask for a draft, open its preview address, ask for changes, and approve the difference that Claude shows before it publishes. No deploy is needed. Pages, topics and tags change the same way.

D1 holds the only published copy. `pnpm content:export --remote` writes a backup of it to `content/`. Nothing puts such a backup back into the live database. To undo a mistake there, ask Claude to return to a previous copy, or use [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) of D1.

### Content files

To try other content on your computer, add files to `content/` in the form of `sample-content/`, then run `pnpm content:import` and `pnpm og`. The file name of a post becomes its address, so `content/posts/en/cold-start.md` is `/en/blog/cold-start/`.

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
| `firstPubDate` | No | When readers first saw the post, if `pubDate` doesn't say it. The export writes it for a post that was taken back to draft |
| `tags` | No | Slugs from `content/tags.json` |
| `translationKey` | No | The same value on the Turkish and English versions links them |
| `featured` | No | Shows the post as featured on the home page |
| `draft` | No | Keeps the post off the site |
| `image`, `canonical`, `noindex` | No | Own share image, original address, hide from search engines |

## Where things are

```
sample-content/ Example posts and page text for a local site
migrations/     D1 schema
public/         Icons, served as they are
scripts/        Content for the local site, backup of the live content
src/            The Astro site: pages, layouts, components, texts in both languages
src/mcp/        The MCP server: sign-in check and the tools Claude uses
docs/           Design notes and guides for coding agents
cloudflare.config.ts    Worker name, address, database and image bucket
```

To run your own copy, create a bucket for the share images with `pnpm exec cf r2 buckets create --name <name>`. Then replace the database id, bucket name and address in `cloudflare.config.ts`, the database id in the `db:migrate` script, and the details in `src/consts.ts` and `.env`. The scripts fill only a local database: the tables of your live one come from `pnpm exec cf d1 migrations apply <id>`, and its first content is up to you.

## Contributing

Corrections and bug reports are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and report security problems as [SECURITY.md](SECURITY.md) describes.

## License

The code is [MIT licensed](LICENSE). The posts on [mert.gg](https://mert.gg) are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): share and adapt them, as long as you credit mert.gg and link to the post.
