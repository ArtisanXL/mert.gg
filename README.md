# mert.gg

[![CI](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml/badge.svg)](https://github.com/ArtisanXL/mert.gg/actions/workflows/ci.yml)

The source of [mert.gg](https://mert.gg), a personal blog in Turkish and English about Laravel, PHP and Cloudflare. It is an [Astro](https://astro.build) site that runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/) and reads its posts and page text from [D1](https://developers.cloudflare.com/d1/), Cloudflare's SQLite database.

*Türkçe:* mert.gg'nin kaynak kodu. Hata bildirimi ya da düzeltme için Türkçe de yazabilirsin, ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) içinde.

## How it works

Posts are Markdown files in `content/`. An import script checks them, renders them to HTML with highlighted code, and writes them to D1. The Worker reads D1 and renders each page on request, and Cloudflare caches the result for five minutes.

So there are two separate ways to update the site: importing content changes what it says, deploying changes how it works.

## Run it locally

You need Node.js 22.19 or newer and [pnpm](https://pnpm.io). No Cloudflare account is needed, because the local site uses a local database.

```sh
git clone https://github.com/ArtisanXL/mert.gg.git
cd mert.gg
pnpm install
pnpm db:migrate
pnpm content:import
pnpm dev
```

The site is then at `http://localhost:4321`.

## Commands

| Command | What it does |
| :-- | :-- |
| `pnpm dev` | Run the site locally |
| `pnpm build` | Build the Worker |
| `pnpm preview` | Run the built Worker locally |
| `pnpm check` | Check types |
| `pnpm test` | Run the unit tests |
| `pnpm db:migrate` | Apply migrations to the local database |
| `pnpm content:import` | Load `content/` into the local database |
| `pnpm og` | Draw the share images that are missing |

These change the live site, and need `pnpm exec cf auth login` first:

| Command | What it does |
| :-- | :-- |
| `pnpm content:import --remote` | Load `content/` into the live database |
| `pnpm run deploy` | Deploy the Worker |
| `pnpm go-live` | First launch on a new account: fill the live database, check it, deploy (`--local` rehearses) |

## Write a post

Add `content/posts/tr/<slug>.md` or `content/posts/en/<slug>.md`. The file name becomes the address, so `content/posts/en/cold-start.md` is `/en/blog/cold-start/`.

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

Then run `pnpm content:import` to see it locally and `pnpm og` to draw its share image.

## Where things are

```
content/        Posts, page text, topics and tags
migrations/     D1 schema
public/         Icons and share images, served as they are
scripts/        Content import, share images, first launch
src/            The Astro site: pages, layouts, components, texts in both languages
docs/           Design notes and guides for coding agents
cloudflare.config.ts    Worker name, address and database
```

To run your own copy, replace the database id and address in `cloudflare.config.ts`, the database id in the `db:migrate` script, and the details in `src/consts.ts`.

## Contributing

Corrections and bug reports are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and report security problems as [SECURITY.md](SECURITY.md) describes.

## License

The code is [MIT licensed](LICENSE). The posts in `content/posts/` are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): share and adapt them, as long as you credit mert.gg and link to the post.
