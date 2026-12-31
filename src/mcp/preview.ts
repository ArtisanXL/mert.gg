/** The address of a draft on the MCP hostname, and the page of the site that shows it. */
import { isLocale, type Locale } from "~/i18n";
import { getPostUrl } from "~/lib/posts";
import type { Store } from "~/lib/store";
import { isMcpHost } from "./host.ts";

/** With a revision, the address stops working when the draft changes. */
export const previewPath = (locale: Locale, slug: string, revision?: number) =>
  `/preview/${locale}/${slug}/${revision === undefined ? "" : `?revision=${revision}`}`;

interface Preview {
  locale: Locale;
  slug: string;
  /** The path of the post on the site. */
  path: string;
  /** Null when the address shows the draft as it is now. */
  revision: string | null;
}

/** Undefined when this is no preview. */
export function toPreview({ pathname, searchParams }: URL): Preview | undefined {
  const [, locale, slug] = /^\/preview\/([^/]+)\/([^/]+)\/?$/.exec(pathname) ?? [];
  if (!isLocale(locale) || !slug) return undefined;
  return { locale, slug, path: getPostUrl({ locale, slug }), revision: searchParams.get("revision") };
}

/** Ask this after the page has read the post: revisions only go up, so the page then can't show a later one. */
export async function isOutdated(db: D1Database, { locale, slug, revision }: Preview): Promise<boolean> {
  if (revision === null) return false;
  const current = await db
    .prepare("SELECT revision FROM posts WHERE locale = ?1 AND slug = ?2")
    .bind(locale, slug)
    .first<number>("revision");
  return String(current) !== revision;
}

interface PostPage {
  url: string;
  locale: Locale;
  slug: string;
  dev: boolean;
}

/** The posts that the page of one post may show. Only the MCP hostname, behind the sign-in, gets a draft among them. */
export const postsAt = (store: Store, { url, locale, slug, dev }: PostPage) =>
  isMcpHost(new URL(url).hostname, dev) ? store.postsWithDraft(locale, slug) : store.posts(locale);
