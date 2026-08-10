# pnpm Workspace Scaffold — Design

**Date:** 2026-08-10
**Status:** Approved (scaffold-only scope; further decisions deferred)

## Purpose

Stand up a Cloudflare-native pnpm workspace for mert.gg: an Astro blog app and an
empty shared package, with just enough shared tooling to develop both. This is a
scaffold — no CI, no deploy execution, no blog content, no cross-package wiring.
Those are explicit follow-up decisions.

## Scope

In scope:
- pnpm workspace root (`pnpm-workspace.yaml`, root `package.json`)
- `apps/web`: Astro project scaffolded with the Cloudflare Workers adapter
- `packages/shared`: empty package skeleton (not yet consumed by `apps/web`)
- Shared base TypeScript config

Out of scope (explicitly deferred):
- CI/CD pipeline
- Actual Cloudflare deploy (wrangler login, live deploy)
- Blog content / content collections
- Linting/formatting config
- Turborepo or any task runner beyond plain pnpm workspace scripts
- `packages/shared` being consumed by `apps/web`

## Structure

```
mert.gg/
├── package.json          # root, private, packageManager pinned
├── pnpm-workspace.yaml    # packages: apps/*, packages/*
├── tsconfig.base.json     # shared strict TS config
├── apps/
│   └── web/               # Astro blog, Cloudflare Workers adapter
│       ├── package.json
│       ├── astro.config.mjs
│       ├── tsconfig.json   # extends ../../tsconfig.base.json
│       ├── wrangler.jsonc
│       ├── src/
│       └── public/
└── packages/
    └── shared/
        ├── package.json    # name: @mert-gg/shared
        ├── tsconfig.json    # extends ../../tsconfig.base.json
        └── src/
            └── index.ts     # placeholder export
```

## Components

**Root workspace**
- `pnpm-workspace.yaml` declares `apps/*` and `packages/*` as workspace packages.
- Root `package.json` is `private: true`, pins `packageManager` to the installed
  pnpm version (`pnpm@11.18.0`), and exposes convenience scripts that fan out via
  `pnpm --filter` / `pnpm -r` (e.g. a `dev` script for `apps/web`).
- `tsconfig.base.json`: `strict: true`, ES2022 target, bundler module resolution.
  Both packages extend this instead of duplicating compiler options.

**apps/web**
- Scaffolded via `pnpm create astro` (minimal template, TypeScript strict),
  then `astro add cloudflare` to wire the `@astrojs/cloudflare` adapter and
  generate `wrangler.jsonc`.
- Produces the default Astro starter output — a working Worker, no blog-specific
  content yet.

**packages/shared**
- `package.json` named `@mert-gg/shared`.
- `src/index.ts` contains a single placeholder export so the package builds/type-checks.
- Not referenced by `apps/web` yet — the dependency wiring (workspace:* protocol,
  what actually lives in shared) is a later decision.

## Testing / Verification

Scaffold-level only:
- `pnpm install` succeeds at the root.
- `pnpm --filter web build` succeeds (Astro + Cloudflare adapter build passes).
- `pnpm --filter @mert-gg/shared build` (or type-check) succeeds.

No automated tests are added at this stage — there's no logic yet to test.

## Open Decisions (deferred, not blocking this scaffold)

- Whether `apps/web` uses `output: 'server'` vs hybrid/static rendering.
- Blog content structure (content collections, markdown/MDX sources).
- What actually goes into `packages/shared` and when `apps/web` starts consuming it.
- CI/CD setup and actual Cloudflare deployment (wrangler auth, custom domain).
- Linting/formatting (ESLint/Prettier/Biome) and whether to add Turborepo later.
