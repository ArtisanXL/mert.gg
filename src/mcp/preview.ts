/** The address of a draft on the MCP hostname, and the page of the site that shows it. */
import { isLocale, type Locale } from "~/i18n";
import { getPostUrl } from "~/lib/posts";

export const previewPath = (locale: Locale, slug: string) => `/preview/${locale}/${slug}/`;

/** The path of the post on the site, or undefined when this is no preview. */
export function previewedPath(pathname: string): string | undefined {
  const [, locale, slug] = /^\/preview\/([^/]+)\/([^/]+)\/?$/.exec(pathname) ?? [];
  return isLocale(locale) && slug ? getPostUrl({ locale, slug }) : undefined;
}
