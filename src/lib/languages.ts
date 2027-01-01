/** Where the same page, post or tag is in the other language, and what search engines are told about it. */
import { type Locale, LOCALES, localePath, otherLocale } from "~/i18n";
import { getPostUrl, type Post } from "~/lib/posts";

export interface Alternate {
  /** Value of `hreflang`. */
  lang: Locale | "x-default";
  path: string;
}

export interface Languages {
  kind: "page" | "post" | "tag";
  /** For readers. A language is left out when they can't read it there. */
  paths: Partial<Record<Locale, string>>;
  /** For search engines: every language and the default, or nothing when there is only one to offer. */
  alternates: Alternate[];
}

const inEveryLanguage = (pathIn: (locale: Locale) => string, fallback = pathIn("en")): Alternate[] => [
  ...LOCALES.map((lang) => ({ lang, path: pathIn(lang) })),
  { lang: "x-default", path: fallback },
];

/** Of a page or topic, which has the same path in both languages. The home page's default is `/`, which picks the language. */
export function languagesOfPage(path: string): Languages {
  const pathIn = (locale: Locale) => localePath(locale, path);
  return {
    kind: "page",
    paths: { tr: pathIn("tr"), en: pathIn("en") },
    alternates: inEveryLanguage(pathIn, path === "/" ? "/" : undefined),
  };
}

/** Of a tag, which has a page in a language once a published post there uses it. */
export function languagesOfTag(slug: string, posts: Record<Locale, Post[]>): Languages {
  const pathIn = (locale: Locale) => localePath(locale, `/tags/${encodeURIComponent(slug)}`);
  const used = LOCALES.filter((locale) => posts[locale].some(({ tags }) => tags.some((tag) => tag.slug === slug)));
  return {
    kind: "tag",
    paths: Object.fromEntries(used.map((locale) => [locale, pathIn(locale)])),
    alternates: used.length === LOCALES.length ? inEveryLanguage(pathIn) : [],
  };
}

/** Search engines should index the post, and at its address here. */
const isForSearch = (post: Post) => !post.noindex && !post.canonical;

/** Of a post, with the published posts of the other language to find its counterpart in. */
export function languagesOfPost(post: Post, otherPosts: Post[]): Languages {
  const counterpart = post.translationKey
    ? otherPosts.find(({ translationKey }) => translationKey === post.translationKey)
    : undefined;
  const own = getPostUrl(post);
  if (!counterpart) return { kind: "post", paths: { [post.locale]: own }, alternates: [] };
  const other = getPostUrl(counterpart);
  return {
    kind: "post",
    paths: { [post.locale]: own, [otherLocale(post.locale)]: other },
    alternates:
      isForSearch(post) && isForSearch(counterpart)
        ? inEveryLanguage((locale) => (locale === post.locale ? own : other))
        : [],
  };
}
