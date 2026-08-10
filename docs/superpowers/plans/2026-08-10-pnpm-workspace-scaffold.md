# pnpm Workspace Scaffold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Scaffold a Cloudflare-native pnpm workspace with an Astro blog (`apps/web`) on the Cloudflare Workers adapter and an empty shared package (`packages/shared`), per the approved design spec.

**Architecture:** A flat pnpm workspace (`apps/*`, `packages/*`) with a shared root `tsconfig.base.json` that each package extends. `apps/web` is scaffolded with the official Astro CLI and the `@astrojs/cloudflare` adapter wired via `astro add`. `packages/shared` is a minimal TypeScript package with a placeholder export, not yet consumed by `apps/web`.

**Tech Stack:** pnpm 11.18.0, Node 22, Astro (latest, scaffolded live), `@astrojs/cloudflare` (latest, scaffolded live), TypeScript ^7.0.2.

**Spec:** `docs/superpowers/specs/2026-08-10-pnpm-workspace-scaffold-design.md`

## Global Constraints

- Package manager: pnpm, pinned via root `package.json` `"packageManager": "pnpm@11.18.0"`.
- TypeScript strict mode everywhere (`tsconfig.base.json` sets `"strict": true`; every package extends it).
- Out of scope for this plan (do not add): CI/CD, actual `wrangler deploy`, blog content/content collections, linting/formatting config, Turborepo, and wiring `packages/shared` as a dependency of `apps/web`.
- All file/commit content is in English (chat with the user is Turkish, but nothing in this plan touches chat — every artifact here is code/docs, so English throughout).
- Do not add a `Co-Authored-By` line to any commit message.

---

### Task 1: Root pnpm workspace configuration

**Files:**
- Create: `pnpm-workspace.yaml`
- Create: `package.json`
- Create: `tsconfig.base.json`

**Interfaces:**
- Produces: `tsconfig.base.json` at repo root — every package's `tsconfig.json` extends this via a relative path (e.g. `"../../tsconfig.base.json"` from `apps/web` or `packages/shared`).
- Produces: workspace glob patterns `apps/*` and `packages/*` — any package placed under these directories is automatically a workspace member once it has a `package.json`.

- [ ] **Step 1: Create `pnpm-workspace.yaml`**

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

- [ ] **Step 2: Create root `package.json`**

```json
{
  "name": "mert.gg",
  "private": true,
  "packageManager": "pnpm@11.18.0",
  "scripts": {
    "dev": "pnpm --filter web dev",
    "build": "pnpm -r build"
  }
}
```

- [ ] **Step 3: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noUncheckedIndexedAccess": true
  }
}
```

- [ ] **Step 4: Verify `pnpm install` succeeds with no workspace members yet**

Run: `pnpm install`
Expected: exits 0. No `apps/*` or `packages/*` directories exist yet, so pnpm installs only the (empty) root project — this should not error.

- [ ] **Step 5: Commit**

```bash
git add pnpm-workspace.yaml package.json tsconfig.base.json
git commit -m "Add pnpm workspace root config and shared base tsconfig"
```

---

### Task 2: packages/shared skeleton

**Files:**
- Create: `packages/shared/package.json`
- Create: `packages/shared/tsconfig.json`
- Create: `packages/shared/src/index.ts`

**Interfaces:**
- Consumes: `tsconfig.base.json` (Task 1) via `"extends": "../../tsconfig.base.json"`.
- Produces: workspace package `@mert-gg/shared` with a `build` script (`tsc`, emits `dist/index.js` + `dist/index.d.ts`) and a `typecheck` script (`tsc --noEmit`). Not yet consumed by any other package.

- [ ] **Step 1: Create `packages/shared/package.json`**

```json
{
  "name": "@mert-gg/shared",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "typescript": "^7.0.2"
  }
}
```

- [ ] **Step 2: Create `packages/shared/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create `packages/shared/src/index.ts`**

```ts
export const SHARED_PACKAGE_PLACEHOLDER = true;
```

- [ ] **Step 4: Install so the new workspace member is linked**

Run: `pnpm install`
Expected: exits 0, resolves `typescript` into `packages/shared/node_modules` (or the workspace's virtual store), and pnpm now reports 1 workspace project (`@mert-gg/shared`).

- [ ] **Step 5: Verify typecheck passes**

Run: `pnpm --filter @mert-gg/shared typecheck`
Expected: exits 0, no output (no type errors).

- [ ] **Step 6: Verify build passes**

Run: `pnpm --filter @mert-gg/shared build`
Expected: exits 0. `packages/shared/dist/index.js` and `packages/shared/dist/index.d.ts` are created (both gitignored via the existing `dist` rule in `.gitignore`).

- [ ] **Step 7: Commit**

```bash
git add packages/shared/package.json packages/shared/tsconfig.json packages/shared/src/index.ts
git commit -m "Add empty packages/shared skeleton"
```

---

### Task 3: apps/web — Astro blog on Cloudflare Workers adapter

**Files:**
- Create: `apps/web/**` (generated by `create-astro`: `package.json`, `astro.config.mjs`, `tsconfig.json`, `src/pages/index.astro`, `public/`, etc.)
- Modify: `apps/web/tsconfig.json` (extend the root base alongside Astro's own preset)
- Modify: `.gitignore` (add Astro/Wrangler local-state entries)

**Interfaces:**
- Consumes: `tsconfig.base.json` (Task 1) via `"extends": ["astro/tsconfigs/strict", "../../tsconfig.base.json"]`.
- Produces: workspace package `web` (default name from the `create-astro` minimal template) with `dev`/`build`/`preview` scripts, the `@astrojs/cloudflare` adapter registered in `astro.config.mjs`, and a generated `wrangler.jsonc`.

- [ ] **Step 1: Ensure the `apps` directory exists**

Run: `mkdir -p apps`

- [ ] **Step 2: Scaffold the Astro project non-interactively**

Run (from repo root):
```bash
pnpm create astro@latest apps/web -- --template minimal --no-install --no-git --yes
```
Expected: exits 0, creates `apps/web/` containing `package.json`, `astro.config.mjs`, `tsconfig.json`, `src/pages/index.astro`, `public/favicon.svg`. `--no-install` skips dependency install (done once at the workspace root instead), `--no-git` avoids nesting a second git repo inside the pnpm workspace.

- [ ] **Step 3: Verify the scaffolded files exist**

Run: `ls apps/web/package.json apps/web/astro.config.mjs apps/web/src/pages/index.astro`
Expected: all three paths print (no "No such file" errors).

- [ ] **Step 4: Install so the new workspace member is linked**

Run: `pnpm install`
Expected: exits 0, installs `apps/web`'s dependencies (Astro itself) into the workspace.

- [ ] **Step 5: Add the Cloudflare adapter**

Run:
```bash
pnpm --filter web exec astro add cloudflare --yes
```
Expected: exits 0. Installs `@astrojs/cloudflare` into `apps/web`'s dependencies, rewrites `apps/web/astro.config.mjs` to register `cloudflare()` as the adapter, and generates `apps/web/wrangler.jsonc`.

- [ ] **Step 6: Verify the adapter is wired**

Run: `grep -l cloudflare apps/web/astro.config.mjs && test -f apps/web/wrangler.jsonc && echo OK`
Expected: prints `apps/web/astro.config.mjs` followed by `OK`.

- [ ] **Step 7: Point `apps/web/tsconfig.json` at the shared base config**

Read `apps/web/tsconfig.json` (generated by `create-astro`, currently `{"extends": "astro/tsconfigs/strict"}`) and change the `extends` field to an array so it keeps Astro's required project settings and picks up the shared strict base:

```json
{
  "extends": ["astro/tsconfigs/strict", "../../tsconfig.base.json"]
}
```

- [ ] **Step 8: Add Astro/Wrangler local-state entries to `.gitignore`**

Append to the end of the existing `.gitignore`:

```
# Astro
.astro/

# Wrangler
.wrangler/
.dev.vars
```

- [ ] **Step 9: Verify the app builds**

Run: `pnpm --filter web build`
Expected: exits 0, creates `apps/web/dist/` (already covered by the existing `dist` rule in `.gitignore`).

- [ ] **Step 10: Verify the whole workspace builds together**

Run: `pnpm -r build`
Expected: exits 0, runs the `build` script in both `packages/shared` and `apps/web` with no errors.

- [ ] **Step 11: Commit**

```bash
git add apps/web .gitignore
git commit -m "Scaffold apps/web Astro blog with Cloudflare Workers adapter"
```

---

## Plan Self-Review Notes

- Spec coverage: root workspace config (Task 1), `packages/shared` skeleton (Task 2), `apps/web` Astro + Cloudflare adapter scaffold with shared base tsconfig (Task 3) all map directly to the spec's "Structure" and "Components" sections. The spec's "Testing / Verification" commands (`pnpm install`, `pnpm --filter web build`, `pnpm --filter @mert-gg/shared build`/typecheck) are each present as explicit verify steps.
- Out-of-scope items from the spec (CI/CD, real deploy, blog content, lint/format, Turborepo, shared→web wiring) are called out in Global Constraints so no task accidentally adds them.
- `create-astro` and `astro add` flag names (`--template`, `--no-install`, `--no-git`, `--yes`, `-y`) were confirmed against the current Astro CLI reference rather than assumed. `typescript` version (`^7.0.2`) was checked against the live npm registry rather than assumed.
