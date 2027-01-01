/** Reads `content/` and turns it into the rows that go into the local D1. */
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";
import type { Deleted } from "../../src/lib/deleted-content.ts";
import type { ListedPicture } from "../../src/lib/pictures.ts";
import { countWords, fieldProblems, linkProblems } from "../../src/lib/content-checks.ts";
import { createRenderer } from "../../src/lib/markdown.ts";

export const isThere = (path: string) => access(path).then(() => true, () => false);

export const LOCALES = ["tr", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export interface PostSource {
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  translationKey: string | null;
  status: "draft" | "published";
  featured: boolean;
  noindex: boolean;
  canonical: string | null;
  image: string | null;
  /** Null for a draft that was never published. */
  publishedAt: string | null;
  revisedAt: string | null;
  /** Null when the other fields say it: a published post was first published at its publish date, a draft never. */
  firstPublishedAt: string | null;
  tags: string[];
  markdown: string;
  html: string;
  wordCount: number;
}

export interface TagSource {
  slug: string;
  tr: string;
  en: string;
}

interface TopicText {
  title: string;
  descriptionMeta: string;
  intro: string;
}

export interface TopicSource {
  slug: string;
  match: { all: string[]; any: string[] };
  tr: TopicText;
  en: TopicText;
}

export interface PageSource {
  locale: Locale;
  slug: string;
  body: string;
}

/** The record of a picture. Its file is at the address, inside `content/`. */
export type PictureSource = Pick<ListedPicture, "address" | "width" | "height" | "fileName" | "storedAt">;

/** What was deleted, with what it said as JSON. */
export type DeletedSource = Omit<Deleted, "copy" | "body"> & { body: unknown };

export interface Content {
  posts: PostSource[];
  tags: TagSource[];
  topics: TopicSource[];
  pages: PageSource[];
  pictures: PictureSource[];
  deleted: DeletedSource[];
}

/** Parses one post file. Throws with the file's name when its frontmatter is wrong. */
export function parsePost(source: string, locale: Locale, slug: string): Omit<PostSource, "html"> {
  const { data, content } = matter(source, {});
  const problems = fieldProblems(data);
  if (problems.length > 0) {
    throw new Error(`content/posts/${locale}/${slug}.md: ${problems.join(", ")}`);
  }
  return {
    locale,
    slug,
    title: data.title,
    description: data.description,
    translationKey: data.translationKey ?? null,
    status: data.draft ? "draft" : "published",
    featured: data.featured ?? false,
    noindex: data.noindex ?? false,
    canonical: data.canonical ?? null,
    image: data.image ?? null,
    publishedAt: data.pubDate ? new Date(data.pubDate).toISOString() : null,
    revisedAt: data.updatedDate ? new Date(data.updatedDate).toISOString() : null,
    firstPublishedAt: data.firstPubDate ? new Date(data.firstPubDate).toISOString() : null,
    tags: data.tags ?? [],
    markdown: content.trim(),
    wordCount: countWords(content),
  };
}

/** Mistakes that only show when the files are read together. */
export const findProblems = ({ posts, tags }: Pick<Content, "posts" | "tags">): string[] => linkProblems(posts, tags);

/** `content/` is not in git: `pnpm content:export` makes it. Without it, the local site uses the sample. */
export async function contentDir(root: string): Promise<string> {
  const own = join(root, "content");
  return (await isThere(own)) ? own : join(root, "sample-content");
}

export async function readContent(dir: string): Promise<Content> {
  const json = async (path: string) => JSON.parse(await readFile(join(dir, path), "utf8"));
  const listIn = async (path: string) => ((await isThere(join(dir, path))) ? json(path) : []);
  const names = async (path: string, extension: string) =>
    (await readdir(join(dir, path)))
      .filter((file) => file.endsWith(extension))
      .map((file) => file.slice(0, -extension.length))
      .sort();

  const render = await createRenderer();
  const posts: PostSource[] = [];
  const pages: PageSource[] = [];
  for (const locale of LOCALES) {
    for (const slug of await names(`posts/${locale}`, ".md")) {
      const post = parsePost(await readFile(join(dir, `posts/${locale}/${slug}.md`), "utf8"), locale, slug);
      posts.push({ ...post, html: (await render(post.markdown)).html });
    }
    for (const slug of await names(`pages/${locale}`, ".json")) {
      pages.push({ locale, slug, body: JSON.stringify(await json(`pages/${locale}/${slug}.json`)) });
    }
  }
  const pictures: PictureSource[] = await listIn("pictures.json");
  for (const { address } of pictures) {
    if (!(await isThere(join(dir, address)))) throw new Error(`content${address} is missing`);
  }
  return {
    posts,
    pages,
    tags: await json("tags.json"),
    topics: await json("topics.json"),
    pictures,
    deleted: await listIn("deleted.json"),
  };
}
