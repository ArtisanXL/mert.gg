/** Reads what the formatted text of a post leads to and shows. */
import { BRAND, SITE } from "~/consts";
import type { Locale } from "~/i18n";
import { getPostUrl } from "./posts.ts";

export interface Address {
  /** As the text has it. */
  written: string;
  /** Null when no browser could open it. */
  url: URL | null;
}

export const isOnSite = ({ url }: Pick<Address, "url">): boolean => url?.host === BRAND;

export interface ShownPicture extends Address {
  /** What readers get who can't see the picture. Null when there is none. */
  description: string | null;
}

/** Comments, scripts and styles are matched whole, so that nothing in them counts. So are tags, whatever their attributes say. */
const PARTS = /<!--[\s\S]*?--!?>|<(script|style)\b[\s\S]*?<\/\1>|<(a|area|img|source|video)(?=[\s>])((?:"[^"]*"|[^">])*)>|<[a-z](?:"[^"]*"|[^">])*>/g;

const decode = (value: string) => value.replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));

const attributesOf = (tag: string): Record<string, string | undefined> =>
  Object.fromEntries(Array.from(tag.matchAll(/\s([^\s=]+)="([^"]*)"/g), ([, name, value]) => [name!, decode(value!)]));

/** The pictures that a tag shows, one of which the browser picks. */
const sourcesOf = ({ src, srcset = "", poster }: Record<string, string | undefined>, tag: string): string[] => {
  const candidates = Array.from(srcset.matchAll(/[^\s,]\S*[^\s,](?=[\s,]|$)(?:\s+[\d.]+[wxh])*/g), ([candidate]) => candidate.split(/\s/)[0]!);
  const found = tag === "video" ? [poster] : tag === "img" ? [src, ...candidates] : candidates;
  return [...new Set(found.filter((address) => address !== undefined))];
};

/**
 * The formatted text is read, not the Markdown, because every way to write a link or picture looks the same there:
 * code is escaped, and attributes are always in double quotes.
 * A `source` has the description of the `img` that follows it.
 */
export function readFormattedText(html: string, post: { locale: Locale; slug: string }): { links: Address[]; pictures: ShownPicture[] } {
  const links: Address[] = [];
  const pictures: ShownPicture[] = [];
  let sources: ShownPicture[] = [];
  const toAddress = (written: string): Address => ({ written, url: URL.parse(written, SITE.url + getPostUrl(post)) });
  for (const [, , tag, text = ""] of html.matchAll(PARTS)) {
    if (!tag) continue;
    const attributes = attributesOf(text);
    if (tag === "a" || tag === "area") {
      if (attributes.href !== undefined) links.push(toAddress(attributes.href));
      continue;
    }
    const description = (attributes.alt ?? attributes["aria-label"])?.trim() || null;
    const shown = sourcesOf(attributes, tag).map((source) => ({ ...toAddress(source), description }));
    pictures.push(...shown);
    if (tag === "source") sources.push(...shown);
    if (tag === "img") {
      for (const source of sources) source.description = description;
      sources = [];
    }
  }
  return { links, pictures };
}
