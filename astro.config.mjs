// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { cacheCloudflare } from "@astrojs/cloudflare/cache";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://mert.gg",
  output: "server",
  trailingSlash: "always",
  // The templates rely on line breaks between inline elements showing as spaces.
  compressHTML: true,
  adapter: cloudflare({ imageService: "passthrough" }),
  cache: { provider: cacheCloudflare() },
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
