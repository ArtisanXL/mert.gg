/** Which pictures posts and pages name, and where a stored picture is used. */
import { BRAND, SITE } from "~/consts";
import type { Locale } from "~/i18n";
import { isOnSite, readFormattedText } from "./formatted-text.ts";

export const PICTURE_FOLDER = "/pictures/";

export const isPicturePath = (pathname: string): boolean => pathname.startsWith(PICTURE_FOLDER);

/** An address as the site gives them, wherever it is in a text. After a hostname it can be another site's. */
const STORED_ADDRESS = /(?<![\w.:-])\/pictures\/[\da-f-]{36}\.webp/g;

/** Any address in the folder, in the hand-written HTML of a page. */
const ADDRESS_IN_PAGE = new RegExp(
  String.raw`(?:^|[\s"'(=,]|(?:https?:)?//${BRAND.replaceAll(".", String.raw`\.`)})(${PICTURE_FOLDER}[^\s"'()<>\\?#,]+)`,
  "g",
);

/** The pictures of this site that a post names in its text or as its share image, stored or not. */
export function picturesInPost({ html, image, ...post }: { locale: Locale; slug: string; html: string; image: string | null }): string[] {
  const { links, pictures } = readFormattedText(html, post);
  const shareImage = image === null ? [] : [{ written: image, url: URL.parse(image, SITE.url) }];
  const named = [...links, ...pictures, ...shareImage].filter(isOnSite).map(({ url }) => url!.pathname).filter(isPicturePath);
  return [...new Set([...named, ...(html.match(STORED_ADDRESS) ?? [])])];
}

/** The pictures of this site that the texts of a page name, stored or not. */
export const picturesInPage = (texts: unknown): string[] => [
  ...new Set(Array.from(JSON.stringify(texts).matchAll(ADDRESS_IN_PAGE), ([, address]) => address!)),
];

export const newIn = (after: string[], before: string[]): string[] => after.filter((address) => !before.includes(address));

const MISSING = `FROM json_each(?1) named
  WHERE NOT EXISTS (SELECT 1 FROM pictures WHERE address = named.value AND deleting_since IS NULL)`;

/** Finds which of these can't be used. One that is being deleted counts as not there. */
export const missingPicturesStatement = (db: D1Database, addresses: string[]) =>
  db.prepare(`SELECT named.value AS address ${MISSING}`).bind(JSON.stringify(addresses));

export async function missingPictures(db: D1Database, addresses: string[]): Promise<string[]> {
  if (addresses.length === 0) return [];
  const { results } = await missingPicturesStatement(db, addresses).all<{ address: string }>();
  return results.map(({ address }) => address);
}

/** Stops the batch, with an empty previous copy, when one of these can't be used. */
export const picturesAreThereStatement = (db: D1Database, addresses: string[]) =>
  db
    .prepare(`INSERT INTO previous_copies (kind, subject, body) SELECT 'post', '', NULL WHERE EXISTS (SELECT 1 ${MISSING})`)
    .bind(JSON.stringify(addresses));

/** Why these can't be used, or undefined when all of them can. */
export async function pictureProblem(db: D1Database, addresses: string[]): Promise<string | undefined> {
  const [address] = await missingPictures(db, addresses);
  if (address === undefined) return undefined;
  const isStored = await db.prepare("SELECT 1 AS found FROM pictures WHERE address = ?1").bind(address).first();
  return isStored
    ? `The picture ${address} is being deleted and can't be used.`
    : `There is no stored picture at "${address}". See list_pictures.`;
}

/** Where a picture is used, drafts included. Each is an address such as `tr/ornek-yazi`. */
export interface PictureUse {
  texts: string[];
  shareImages: string[];
  pages: string[];
}

const IN_TEXT = "(instr(p.content_md, pictures.address) OR instr(p.content_html, pictures.address))";
const IN_IMAGE = "instr(coalesce(p.image, ''), pictures.address)";
const IN_PAGE = "instr(g.body, pictures.address)";

const addressesOf = (rows: string, name: string) =>
  `(SELECT json_group_array(${name}.locale || '/' || ${name}.slug ORDER BY ${name}.locale, ${name}.slug) FROM ${rows})`;

/** SQL for a `PictureUse` as JSON, in a query on `pictures`. */
export const USE_JSON = `json_object(
  'texts', json(${addressesOf(`posts p WHERE ${IN_TEXT}`, "p")}),
  'shareImages', json(${addressesOf(`posts p WHERE ${IN_IMAGE}`, "p")}),
  'pages', json(${addressesOf(`pages g WHERE ${IN_PAGE}`, "g")}))`;

/** SQL condition in a query on `pictures`. */
export const IS_USED = `(EXISTS (SELECT 1 FROM posts p WHERE ${IN_TEXT} OR ${IN_IMAGE}) OR EXISTS (SELECT 1 FROM pages g WHERE ${IN_PAGE}))`;
