/**
 * Topic clusters (pillar pages). A topic lives in D1: its texts per locale and
 * the tags a post needs to belong to it.
 */
import type { Tag } from "~/lib/posts";

export interface Topic {
  slug: string;
  title: string;
  /** Meta description. */
  description: string;
  intro: string;
  /** A post needs every one of these tags… */
  matchAll: string[];
  /** …and, when this isn't empty, at least one of these. */
  matchAny: string[];
}

export function isInTopic(post: { tags: Pick<Tag, "slug">[] }, topic: Pick<Topic, "matchAll" | "matchAny">): boolean {
  const has = (slug: string) => post.tags.some((tag) => tag.slug === slug);
  return topic.matchAll.every(has) && (topic.matchAny.length === 0 || topic.matchAny.some(has));
}
