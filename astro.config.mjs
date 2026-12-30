// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { cacheCloudflare } from "@astrojs/cloudflare/cache";
import { existsSync } from "node:fs";
import { defineConfig } from "astro/config";

// Variables that are already set win over the file.
if (existsSync(".env")) process.loadEnvFile(".env");
const variables = ["AUTHOR_NAME", "AUTHOR_TWITTER", "AUTHOR_LINKEDIN", "ACCESS_TEAM_DOMAIN", "ACCESS_AUDIENCE"];

export default defineConfig({
  site: "https://mert.gg",
  output: "server",
  trailingSlash: "always",
  // The templates rely on line breaks between inline elements showing as spaces.
  compressHTML: true,
  adapter: cloudflare({ imageService: "passthrough" }),
  cache: { provider: cacheCloudflare() },
  // `src/consts.ts` and `src/mcp/index.ts` read these; the Worker itself needs no variables.
  vite: {
    define: Object.fromEntries(variables.map((key) => [`process.env.${key}`, JSON.stringify(process.env[key] ?? "")])),
  },
  // No visitor sessions, so no KV namespace to set up.
  session: false,
  i18n: {
    defaultLocale: "tr",
    locales: ["tr", "en"],
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false },
  },
  // Pages are rendered on request: prefetching every visible link would cost a
  // Worker call and D1 reads each.
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
});
