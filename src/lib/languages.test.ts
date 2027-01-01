import { describe, expect, it } from "vitest";
import { languagesOfPage, languagesOfPost, languagesOfTag } from "./languages";
import type { Post } from "./posts";

const post = (fields: Partial<Post> & { slug: string }, ...tags: string[]): Post => ({
  id: 1,
  locale: "tr",
  title: "",
  description: "",
  pubDate: new Date("2026-01-01"),
  featured: false,
  noindex: false,
  wordCount: 100,
  tags: tags.map((slug) => ({ slug, label: slug })),
  ...fields,
});

const tr = post({ slug: "soguk", translationKey: "cold" });
const en = post({ slug: "cold", locale: "en", translationKey: "cold" });
const paths = { tr: "/tr/blog/soguk/", en: "/en/blog/cold/" };

describe("a post", () => {
  it("leads to its counterpart, in both directions", () => {
    const expected = {
      kind: "post",
      paths,
      alternates: [
        { lang: "tr", path: paths.tr },
        { lang: "en", path: paths.en },
        { lang: "x-default", path: paths.en },
      ],
    };
    expect(languagesOfPost(tr, [post({ slug: "x", locale: "en" }), en])).toEqual(expected);
    expect(languagesOfPost(en, [tr])).toEqual(expected);
  });

  it("is in one language without a counterpart", () => {
    const alone = { kind: "post", paths: { tr: "/tr/blog/soguk/" }, alternates: [] };
    expect(languagesOfPost(tr, [post({ slug: "x", locale: "en" })])).toEqual(alone);
    expect(languagesOfPost({ ...tr, translationKey: undefined }, [post({ slug: "x", locale: "en" })])).toEqual(alone);
  });

  it.each([{ noindex: true }, { canonical: "https://example.com/cold" }])(
    "with %o on either side leads readers there, but not search engines",
    (hidden) => {
      expect(languagesOfPost(tr, [{ ...en, ...hidden }])).toEqual({ kind: "post", paths, alternates: [] });
      expect(languagesOfPost({ ...tr, ...hidden }, [en])).toEqual({ kind: "post", paths, alternates: [] });
    },
  );
});

describe("a tag", () => {
  const posts = { tr: [post({ slug: "a" }, "edge", "yazılım")], en: [post({ slug: "b", locale: "en" }, "edge")] };

  it("leads to the other language only when a post there has it", () => {
    expect(languagesOfTag("edge", posts)).toMatchObject({
      paths: { tr: "/tr/tags/edge/", en: "/en/tags/edge/" },
      alternates: [{ lang: "tr" }, { lang: "en" }, { lang: "x-default", path: "/en/tags/edge/" }],
    });
    expect(languagesOfTag("yazılım", posts)).toEqual({
      kind: "tag", paths: { tr: "/tr/tags/yaz%C4%B1l%C4%B1m/" }, alternates: [],
    });
  });
});

it("sends search engines from the home page to the address that picks a language, and from others to English", () => {
  expect(languagesOfPage("/").alternates).toContainEqual({ lang: "x-default", path: "/" });
  expect(languagesOfPage("/about").alternates).toContainEqual({ lang: "x-default", path: "/en/about/" });
  expect(languagesOfPage("/about").paths).toEqual({ tr: "/tr/about/", en: "/en/about/" });
});
