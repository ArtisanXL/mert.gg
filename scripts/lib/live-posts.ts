/** Compares the posts in a database with the ones in `content/`. */
import type { Content } from "./content.ts";

/** What `cf d1 raw` prints for one statement. */
export interface RawResult {
  success: boolean;
  results: { columns: string[]; rows: unknown[][] };
}

/** Before migration 0002 `posts` has no `locale`; that migration keeps such rows as Turkish. */
export function postKeys({ results: { columns, rows } }: RawResult): string[] {
  const locale = columns.indexOf("locale");
  const slug = columns.indexOf("slug");
  return rows.map((row) => `${locale < 0 ? "tr" : row[locale]}/${row[slug]}`);
}

export function comparePosts(found: string[], posts: Pick<Content["posts"][number], "locale" | "slug">[]) {
  const wanted = posts.map((post) => `${post.locale}/${post.slug}`);
  return {
    extra: found.filter((key) => !wanted.includes(key)),
    missing: wanted.filter((key) => !found.includes(key)),
  };
}
