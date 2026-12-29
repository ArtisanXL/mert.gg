/** Reads `content/` and turns it into the rows that go into D1. */
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import matter from "gray-matter";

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
  publishedAt: string;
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

const FIELDS: Record<string, "string" | "date" | "boolean" | "strings"> = {
  title: "string",
  description: "string",
  pubDate: "date",
  updatedDate: "date",
  tags: "strings",
  featured: "boolean",
  draft: "boolean",
  translationKey: "string",
  image: "string",
  canonical: "string",
  noindex: "boolean",
};
const REQUIRED = ["title", "description", "pubDate"];

const isType = {
  string: (v: unknown) => typeof v === "string" && v.trim() !== "",
  date: (v: unknown) => !Number.isNaN(new Date(v as string).valueOf()),
  boolean: (v: unknown) => typeof v === "boolean",
  strings: (v: unknown) => Array.isArray(v) && v.every((item) => typeof item === "string"),
};

/** Parses one post file. Throws with the file's name when its frontmatter is wrong. */
export function parsePost(source: string, locale: Locale, slug: string): Omit<PostSource, "html"> {
  const { data, content } = matter(source, {});
  const problems = [
    ...REQUIRED.filter((key) => data[key] === undefined).map((key) => `"${key}" is missing`),
    ...Object.entries(data).flatMap(([key, value]) => {
      const type = FIELDS[key];
      if (!type) return `"${key}" is not a known field`;
      return isType[type](value) ? [] : `"${key}" should be a ${type}`;
    }),
  ];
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
    publishedAt: new Date(data.pubDate).toISOString(),
    revisedAt: data.updatedDate ? new Date(data.updatedDate).toISOString() : null,
    tags: data.tags ?? [],
    markdown: content.trim(),
    wordCount: content.trim().split(/\s+/).length,
  };
}

/** Same Markdown pipeline and code themes the site has always used. */
export async function createRenderer(): Promise<(markdown: string) => Promise<string>> {
  const processor = await createMarkdownProcessor({
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: true,
    },
  });
  return async (markdown) => (await processor.render(markdown)).code;
}

/** Mistakes that only show when the files are read together. */
export function findProblems({ posts, tags }: Pick<Content, "posts" | "tags">): string[] {
  const known = new Set(tags.map((tag) => tag.slug));
  const problems: string[] = [];
  const versions = new Map<string, string>();
  for (const post of posts) {
    const name = `${post.locale}/${post.slug}`;
    for (const tag of post.tags) {
      if (!known.has(tag)) problems.push(`${name}: tag "${tag}" is not in content/tags.json`);
    }
    if (!post.translationKey) continue;
    const key = `${post.locale}:${post.translationKey}`;
    const other = versions.get(key);
    if (other) problems.push(`${name}: translationKey "${post.translationKey}" is also on ${other}`);
    versions.set(key, name);
  }
  return problems;
}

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
