# mert.gg

Astro on Cloudflare Workers, with posts and page text in D1.

```sh
pnpm install
pnpm db:migrate
pnpm content:import
pnpm dev
```

| Command | What it does |
| :-- | :-- |
| `pnpm dev` | Local site at `localhost:4321`, with a local D1 |
| `pnpm build` / `pnpm preview` | Build the Worker / run the built Worker locally |
| `pnpm check` / `pnpm test` | Types / unit tests |
| `pnpm db:migrate` | Apply migrations to the local D1 |
| `pnpm content:import` | Load `content/` into the local D1 (`--remote` for the live one) |
| `pnpm og` | Draw missing share images |
| `pnpm run deploy` | Deploy the Worker |
| `pnpm go-live` | First launch: fill the live D1, check it, deploy (`--local` rehearses) |

How content is organised is in [AGENTS.md](./AGENTS.md).
