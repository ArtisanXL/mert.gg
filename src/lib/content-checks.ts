/** The checks on content that hold wherever it is saved: the scripts and the Worker use the same ones. */

const FIELDS: Record<string, "string" | "date" | "boolean" | "strings"> = {
  title: "string",
  description: "string",
  pubDate: "date",
  updatedDate: "date",
  firstPubDate: "date",
  tags: "strings",
  featured: "boolean",
  draft: "boolean",
  translationKey: "string",
  image: "string",
  canonical: "string",
  noindex: "boolean",
};

const isType = {
  string: (v: unknown) => typeof v === "string" && v.trim() !== "",
  date: (v: unknown) => v !== null && !Number.isNaN(new Date(v as string).valueOf()),
  boolean: (v: unknown) => typeof v === "boolean",
  strings: (v: unknown) => Array.isArray(v) && v.every((item) => typeof item === "string"),
};

/** Mistakes in the fields of one post, named as in its file. Only a draft can be without a publish date. */
export function fieldProblems(data: Record<string, unknown>): string[] {
  const required = ["title", "description", ...(data.draft === true ? [] : ["pubDate"])];
  return [
    ...required.filter((key) => data[key] === undefined).map((key) => `"${key}" is missing`),
    ...Object.entries(data).flatMap(([key, value]) => {
      const type = FIELDS[key];
      if (!type) return `"${key}" is not a known field`;
      return isType[type](value) ? [] : `"${key}" should be a ${type}`;
    }),
  ];
}

/** Mistakes in the slug of a post or a tag. */
export const slugProblems = (slug: string): string[] =>
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? [] : ['"slug" can only have a-z, 0-9 and single hyphens between them'];

interface Linked {
  locale: string;
  slug: string;
  tags: string[];
  translationKey: string | null;
}

/** Mistakes that only show when the posts and tags are looked at together. */
export function linkProblems(posts: Linked[], tags: { slug: string }[]): string[] {
  const known = new Set(tags.map((tag) => tag.slug));
  const problems: string[] = [];
  const versions = new Map<string, string>();
  for (const post of posts) {
    const name = `${post.locale}/${post.slug}`;
    for (const tag of post.tags) {
      if (!known.has(tag)) problems.push(`${name}: tag "${tag}" does not exist`);
    }
    if (!post.translationKey) continue;
    const key = `${post.locale}:${post.translationKey}`;
    const other = versions.get(key);
    if (other) problems.push(`${name}: translationKey "${post.translationKey}" is also on ${other}`);
    versions.set(key, name);
  }
  return problems;
}

export const countWords = (markdown: string): number => markdown.trim().split(/\s+/).length;
