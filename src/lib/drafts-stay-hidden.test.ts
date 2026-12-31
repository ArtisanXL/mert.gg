import type { APIContext } from "astro";
import { expect, it } from "vitest";
import { GET as llms } from "~/pages/llms.txt.ts";
import { GET as sitemap } from "~/pages/sitemap-0.xml.ts";
import { GET as rss } from "~/pages/[lang]/rss.xml.ts";
import { createStore } from "./store.ts";
import { sampleDatabase } from "./test-database.ts";

it("leaves drafts out of the feed, the sitemap and llms.txt", async () => {
  const locals = { store: createStore(await sampleDatabase()) };
  const context = { locals, params: { lang: "en" }, site: new URL("https://mert.gg") } as unknown as APIContext;
  for (const page of [llms, sitemap, rss]) {
    const body = await (await page(context)).text();
    expect(body).toContain("/en/blog/sample-post/");
    expect(body).not.toContain("sample-draft");
  }
});
