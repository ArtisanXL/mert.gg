/** Reads what the formatted text of a post leads to and shows. */
import { SITE } from "~/consts";
import type { Locale } from "~/i18n";
import { getPostUrl } from "./posts.ts";

export interface Address {
  /** As the text has it. */
  written: string;
  /** Null when no browser could open it. */
  url: URL | null;
}

export interface ShownPicture extends Address {
  /** What readers get who can't see the picture. Null when there is none. */
  description: string | null;
}

/** Comments, scripts and styles are matched whole, so that nothing in them counts. So are tags, whatever their attributes say. */
const PARTS = /<!--[\s\S]*?--!?>|<(script|style)\b[\s\S]*?<\/\1>|<(a|img)(?=[\s>])((?:"[^"]*"|[^">])*)>|<[a-z](?:"[^"]*"|[^">])*>/g;

const decode = (value: string) => value.replace(/&#x([\da-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));

const attributesOf = (tag: string): Record<string, string | undefined> =>
  Object.fromEntries(Array.from(tag.matchAll(/\s([^\s=]+)="([^"]*)"/g), ([, name, value]) => [name!, decode(value!)]));

/**
 * The formatted text is read, not the Markdown, because every way to write a link or picture looks the same there:
 * code is escaped, and attributes are always in double quotes.
 */
export function readFormattedText(html: string, post: { locale: Locale; slug: string }): { links: Address[]; pictures: ShownPicture[] } {
  const links: Address[] = [];
  const pictures: ShownPicture[] = [];
  const toAddress = (written: string): Address => ({ written, url: URL.parse(written, SITE.url + getPostUrl(post)) });
  for (const [, , tag, attributes = ""] of html.matchAll(PARTS)) {
    const { href, src, alt } = attributesOf(attributes);
    if (tag === "a" && href !== undefined) links.push(toAddress(href));
    if (tag === "img" && src !== undefined) pictures.push({ ...toAddress(src), description: alt?.trim() || null });
  }
  return { links, pictures };
}
