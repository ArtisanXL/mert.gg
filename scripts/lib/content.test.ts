import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findProblems, parsePost, readContent } from "./content.ts";
import { createRenderer } from "../../src/lib/markdown.ts";
import { chunk, toStatements } from "./statements.ts";

const file = (frontmatter: string) => `---\n${frontmatter}\n---\n\nHello **there** world\n`;
const minimal = "title: T\ndescription: D\npubDate: 2026-04-21";

describe("parsePost", () => {
  it("fills in what the file leaves out", () => {
    expect(parsePost(file(minimal), "tr", "a")).toMatchObject({
      publishedAt: "2026-04-21T00:00:00.000Z",
      revisedAt: null,
      status: "published",
      tags: [],
      markdown: "Hello **there** world",
      wordCount: 3,
    });
  });

  it("lets only a draft go without a publish date", () => {
    const undated = "title: T\ndescription: D";
    expect(parsePost(file(`${undated}\ndraft: true`), "tr", "a").publishedAt).toBeNull();
    expect(() => parsePost(file(undated), "tr", "a")).toThrow('"pubDate" is missing');
  });

  it("names the file and every mistake in it", () => {
    expect(() => parsePost(file("title: 5\npubDate: soon\ntagz: [a]"), "en", "bad")).toThrow(
      'content/posts/en/bad.md: "description" is missing, "title" should be a string, "pubDate" should be a date, "tagz" is not a known field',
    );
  });
});

it("highlights code for both themes", async () => {
  const { html } = await (await createRenderer())('```js\nconst a = "b";\n```');
  expect(html).toContain("astro-code-themes github-light github-dark");
  expect(html).toContain("--shiki-dark:");
});

it("reports unknown tags and doubled translation keys", async () => {
  const one = { ...parsePost(file(`${minimal}\ntags: [nope]\ntranslationKey: k`), "tr", "one"), html: "" };
  expect(findProblems({ posts: [one, { ...one, slug: "two", tags: [] }], tags: [] })).toEqual([
    'tr/one: tag "nope" does not exist',
    'tr/two: translationKey "k" is also on tr/one',
  ]);
});

describe("the sample content", async () => {
  const content = await readContent(join(import.meta.dirname, "../../sample-content"));

  it("has no problems", () => expect(findProblems(content)).toEqual([]));

  it("has the same pages with the same fields in both languages", () => {
    const shape = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(shape)
        : value && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, shape(v)]))
          : typeof value;
    const pages = (locale: string) =>
      content.pages.filter((p) => p.locale === locale).map((p) => [p.slug, shape(JSON.parse(p.body))]);
    expect(pages("en")).toEqual(pages("tr"));
  });

  it("fits on the command line in chunks, losing nothing", () => {
    const statements = toStatements(content);
    const chunks = chunk(statements);
    expect(chunks.flat()).toEqual(statements);
    for (const group of chunks) expect(Buffer.byteLength(JSON.stringify(group))).toBeLessThan(128 * 1024);
  });
});
