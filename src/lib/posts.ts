import type { Locale } from "~/i18n";

export interface Tag {
  slug: string;
  label: string;
}

export interface Post {
  id: number;
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  pubDate: Date;
  /** When set, surfaces as `dateModified` on BlogPosting JSON-LD. */
  updatedDate?: Date;
  tags: Tag[];
  featured: boolean;
  /** Hidden from search engines and the sitemap, still rendered. */
  noindex: boolean;
  /** External canonical URL when the post is a cross-post. */
  canonical?: string;
  /** Replaces the generated `og.png`. */
  image?: string;
  /** Key shared between language variants of the same post. */
  translationKey?: string;
  wordCount: number;
}

/** The home page shows the newest featured posts, and has room for this many. */
export const FEATURED_ON_HOME = 2;

export function getPostUrl(post: Pick<Post, "locale" | "slug">): string {
  return `/${post.locale}/blog/${post.slug}/`;
}

/** Tags used by the given posts, most used first. */
export function countTags(posts: Post[]): Array<Tag & { count: number }> {
  const counts = new Map<string, Tag & { count: number }>();
  for (const post of posts) {
    for (const tag of post.tags) {
      const entry = counts.get(tag.slug);
      if (entry) entry.count++;
      else counts.set(tag.slug, { ...tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

export function readingMinutes(post: Pick<Post, "wordCount">): number {
  return Math.max(1, Math.round(post.wordCount / 200));
}

/** Slug of the same post in the other language, if there is one. */
export function counterpartSlug(post: Post, otherPosts: Post[]): string | undefined {
  if (!post.translationKey) return undefined;
  return otherPosts.find((p) => p.translationKey === post.translationKey)?.slug;
}
