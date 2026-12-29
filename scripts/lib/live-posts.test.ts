import { expect, it } from "vitest";
import { comparePosts, postKeys } from "./live-posts.ts";

const raw = (columns: string[], rows: unknown[][]) => ({ success: true, results: { columns, rows } });

it("reads a database from before posts had a locale as Turkish", () => {
  expect(postKeys(raw(["id", "slug"], [[1, "a"]]))).toEqual(["tr/a"]);
});

it("tells the same slug in two languages apart", () => {
  const found = postKeys(raw(["slug", "locale"], [["a", "tr"], ["old", "en"]]));
  expect(comparePosts(found, [{ locale: "tr", slug: "a" }, { locale: "en", slug: "a" }])).toEqual({
    extra: ["en/old"],
    missing: ["en/a"],
  });
});
