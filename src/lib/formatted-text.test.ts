import { describe, expect, it } from "vitest";
import { readFormattedText } from "./formatted-text.ts";
import { createRenderer } from "./markdown.ts";

const render = await createRenderer();
const read = async (markdown: string) => readFormattedText((await render(markdown)).html, { locale: "en", slug: "asked" });
const links = async (markdown: string) => (await read(markdown)).links.map(({ url }) => url?.href ?? null);

describe("reading the formatted text", () => {
  it("finds a link however it is written", async () => {
    for (const markdown of [
      "[a](https://example.com/x)", "<https://example.com/x>", "https://example.com/x", "[a][1]\n\n[1]: https://example.com/x",
      "<a class='b' HREF='https://example.com/x'>a</a>", '<a title="a > b" href="https://example.com/x">a</a>', "[`code`](https://example.com/x)",
    ]) expect(await links(markdown), markdown).toEqual(["https://example.com/x"]);
  });

  it("finds a picture however it is written, with its description", async () => {
    const picture = { written: "/pictures/a.webp", description: "A & B" };
    for (const markdown of ["![A & B](/pictures/a.webp)", "![A & B][1]\n\n[1]: /pictures/a.webp", '<img alt="A &amp; B" src="/pictures/a.webp">', "<img src='/pictures/a.webp' alt='A & B' />"]) {
      expect((await read(markdown)).pictures, markdown).toMatchObject([picture]);
    }
    expect((await read('![](a.png) <img src="b.png"> ![ ](c.png)')).pictures.map(({ description }) => description)).toEqual([null, null, null]);
  });

  it("finds the other ways that HTML has for links and pictures", async () => {
    const written = async (markdown: string) => (await read(markdown)).pictures.map((picture) => picture.written);
    expect(await links('<map><area href="https://example.com/x"></map>')).toEqual(["https://example.com/x"]);
    expect(await written('<img srcset="/a.png 1x, /b,c.png 2x" src="/a.png">')).toEqual(["/a.png", "/b,c.png"]);
    expect(await written('<picture><source srcset="/a.webp"><img src="/a.png"></picture>')).toEqual(["/a.webp", "/a.png"]);
    expect(await written('<video poster="/a.png" src="/a.mp4"><source src="/b.mp4"></video>')).toEqual(["/a.png"]);
  });

  it("takes the description of a source from its picture, and that of a video from its label", async () => {
    const descriptions = async (markdown: string) => (await read(markdown)).pictures.map(({ description }) => description);
    expect(await descriptions('<picture><source srcset="/a.webp"><img src="/a.png" alt="A"></picture> ![B](/b.png)')).toEqual(["A", "A", "B"]);
    expect(await descriptions('<video poster="/a.png" aria-label="A"></video> <video poster="/b.png"></video>')).toEqual(["A", null]);
  });

  it("ignores comments, code, scripts and what attributes say", async () => {
    const html = '<a href="https://example.com/x">a</a><img src="/a.png">';
    for (const markdown of [
      `<!-- ${html} -->`, `\`${html}\``, `\`\`\`html\n${html}\n\`\`\``, `    ${html}`, `<script>const a = '${html}';</script>`,
      `<span title='${html}'>a</span>`, "<abbr href=\"https://example.com/x\">a</abbr>",
    ]) expect(await read(markdown), markdown).toEqual({ links: [], pictures: [] });
    expect(await links(`<span title="<!--">a</span> [a](https://example.com/x) <!-- b -->`)).toEqual(["https://example.com/x"]);
  });

  it("completes addresses from the post, and keeps what can't be opened as written", async () => {
    expect(await links("[a](../other/?b=1&c=2) [b](#part) [c](mailto:a@example.com)")).toEqual([
      "https://mert.gg/en/blog/other/?b=1&c=2", "https://mert.gg/en/blog/asked/#part", "mailto:a@example.com",
    ]);
    expect((await read("[a](https://[broken)")).links).toEqual([{ written: "https://%5Bbroken", url: null }]);
  });
});

it("collects raw HTML as it is written, but not from code", async () => {
  const markdown = "A <b class='x'>word</b> and `<i>`.\n\n<!-- note -->\n\n> <hr>\n\n```html\n<p>\n```";
  expect((await render(markdown)).rawHtml).toEqual(["<b class='x'>", "</b>", "<!-- note -->", "<hr>"]);
  expect((await render("Only words")).rawHtml).toEqual([]);
});
