/** The address of a draft on the MCP hostname, and the page of the site that shows it. */
import { isLocale, type Locale } from "~/i18n";
import { getPostUrl } from "~/lib/posts";
import type { Store } from "~/lib/store";
import { isMcpHost } from "./host.ts";

export const previewPath = (locale: Locale, slug: string) => `/preview/${locale}/${slug}/`;

/** The path of the post on the site, or undefined when this is no preview. */
export function previewedPath(pathname: string): string | undefined {
  const [, locale, slug] = /^\/preview\/([^/]+)\/([^/]+)\/?$/.exec(pathname) ?? [];
  return isLocale(locale) && slug ? getPostUrl({ locale, slug }) : undefined;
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
