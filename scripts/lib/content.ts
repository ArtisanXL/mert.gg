/** Reads `content/` and turns it into the rows that go into D1. */
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import matter from "gray-matter";
import { countWords, fieldProblems, linkProblems } from "../../src/lib/content-checks.ts";
import { createRenderer } from "../../src/lib/markdown.ts";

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

export interface Content {
  posts: PostSource[];
  tags: TagSource[];
  topics: TopicSource[];
  pages: PageSource[];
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
    tags: data.tags ?? [],
    markdown: content.trim(),
    wordCount: countWords(content),
  };
}

/** Mistakes that only show when the files are read together. */
export const findProblems = ({ posts, tags }: Pick<Content, "posts" | "tags">): string[] => linkProblems(posts, tags);

/**
 * `content/` is not in git: `pnpm content:export` makes it. Without it, a local
 * site can use the sample, but nothing meant for the live site may.
 */
export async function contentDir(root: string, { sample }: { sample: boolean }): Promise<string> {
  const own = join(root, "content");
  if (await access(own).then(() => true, () => false)) return own;
  if (sample) return join(root, "sample-content");
  throw new Error("There is no content/ folder. Get it from the live database first: pnpm content:export --remote");
}

export async function readContent(dir: string): Promise<Content> {
  const json = async (path: string) => JSON.parse(await readFile(join(dir, path), "utf8"));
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
      posts.push({ ...post, html: await render(post.markdown) });
    }
    for (const slug of await names(`pages/${locale}`, ".json")) {
      pages.push({ locale, slug, body: JSON.stringify(await json(`pages/${locale}/${slug}.json`)) });
    }
  }
  return { posts, pages, tags: await json("tags.json"), topics: await json("topics.json") };
}
