/** Changes the hand-written pages: home, about, CV and colophon. Both languages are saved together. */
import { type Locale, LOCALES } from "~/i18n";
import about from "../../sample-content/pages/en/about.json";
import colophon from "../../sample-content/pages/en/colophon.json";
import cv from "../../sample-content/pages/en/cv.json";
import home from "../../sample-content/pages/en/home.json";
import { newIn, pictureProblem, picturesAreThereStatement, picturesInPage } from "./picture-use.ts";
import { saveKeepingCopy } from "./previous-copy.ts";
import { SaveRefused } from "./save-post.ts";

/** The sample has every field that the site shows. */
const SAMPLES = { home, about, cv, colophon };

export type PageSlug = keyof typeof SAMPLES;
export const PAGE_SLUGS = Object.keys(SAMPLES) as [PageSlug, ...PageSlug[]];

export type PageTexts = Record<Locale, unknown>;

export interface PageState {
  slug: PageSlug;
  texts: PageTexts;
  revisions: Record<Locale, number>;
}

export interface PageChange {
  /** Such as `sections.0.h`. The number after the last item of a list adds one. */
  path: string;
  value: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Mistakes in the fields of a page, next to the sample. A list can have any
 * number of items, but a list inside a list is a row with a fixed number of cells.
 */
function shapeProblems(value: unknown, sample: unknown, path: string, isRow = false): string[] {
  if (Array.isArray(sample)) {
    if (!Array.isArray(value)) return [`${path} should be a list`];
    if (isRow && value.length !== sample.length) return [`${path} should have ${sample.length} items`];
    return value.flatMap((item, i) => shapeProblems(item, sample[0], `${path}.${i}`, true));
  }
  if (isObject(sample)) {
    if (!isObject(value)) return [`${path} should have the fields ${Object.keys(sample).join(", ")}`];
    return [
      ...Object.keys(value).filter((key) => !Object.hasOwn(sample, key)).map((key) => `${path}.${key} is not a known field`),
      ...Object.keys(sample).flatMap((key) =>
        Object.hasOwn(value, key) ? shapeProblems(value[key], sample[key], `${path}.${key}`) : [`${path}.${key} is missing`],
      ),
    ];
  }
  return typeof value === "string" && value.trim() !== "" ? [] : [`${path} should be a text`];
}

/** Lists that are not equally long in the two languages. Expects that both have the right fields. */
function matchProblems(tr: unknown, en: unknown, path: string): string[] {
  if (Array.isArray(tr) && Array.isArray(en)) {
    return tr.length === en.length
      ? tr.flatMap((item, i) => matchProblems(item, en[i], `${path}.${i}`))
      : [`${path} has ${tr.length} items in Turkish and ${en.length} in English`];
  }
  if (isObject(tr) && isObject(en)) {
    return Object.keys(tr).flatMap((key) => matchProblems(tr[key], en[key], path ? `${path}.${key}` : key));
  }
  return [];
}

export function changeText(text: unknown, changes: PageChange[]): unknown {
  const copy = structuredClone(text);
  for (const { path, value } of changes) {
    const keys = path.split(".");
    const last = keys.pop()!;
    const parent = keys.reduce<unknown>(
      (at, key) => (typeof at === "object" && at !== null && Object.hasOwn(at, key) ? (at as Record<string, unknown>)[key] : undefined),
      copy,
    );
    if (Array.isArray(parent) && /^\d+$/.test(last) && Number(last) <= parent.length) parent[Number(last)] = value;
    else if (isObject(parent) && Object.hasOwn(parent, last)) parent[last] = value;
    else throw new SaveRefused("invalid", `There is nothing at ${path}. See get_page.`);
  }
  return copy;
}

export async function findPage(db: D1Database, slug: PageSlug): Promise<PageState> {
  const { results } = await db
    .prepare("SELECT locale, revision, body FROM pages WHERE slug = ?1")
    .bind(slug)
    .all<{ locale: Locale; revision: number; body: string }>();
  const rows = LOCALES.map((locale) => [locale, results.find((row) => row.locale === locale)] as const);
  if (rows.some(([, row]) => !row)) throw new SaveRefused("missing", `The page ${slug} is not there in both languages.`);
  return {
    slug,
    texts: Object.fromEntries(rows.map(([locale, row]) => [locale, JSON.parse(row!.body)])) as PageTexts,
    revisions: Object.fromEntries(rows.map(([locale, row]) => [locale, row!.revision])) as Record<Locale, number>,
  };
}

/** Checks new texts for a page and says what they would make of it. Writes nothing. */
export function planPage(before: PageState, texts: PageTexts): PageState {
  const wrong = LOCALES.flatMap((locale) => shapeProblems(texts[locale], SAMPLES[before.slug], locale));
  const problems = wrong.length > 0 ? wrong : matchProblems(texts.tr, texts.en, "");
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
  if (JSON.stringify(texts) === JSON.stringify(before.texts)) {
    throw new SaveRefused("invalid", `This changes nothing on the page ${before.slug}.`);
  }
  return { ...before, texts };
}

async function checkPictures(db: D1Database, addresses: string[]): Promise<void> {
  const problem = await pictureProblem(db, addresses);
  if (problem) throw new SaveRefused("invalid", problem);
}

/** The pictures that a page names after a change and not before. Refuses when one is not there. */
export async function findNewPictures(db: D1Database, before: PageState, after: PageState): Promise<string[]> {
  const pictures = newIn(picturesInPage(after.texts), picturesInPage(before.texts));
  await checkPictures(db, pictures);
  return pictures;
}

/**
 * Saves a page, or stops when it was changed since `page` was read.
 *
 * `newPictures` have to be there. `alongside` is saved with it, or not at all.
 */
export const savePage = (
  db: D1Database,
  { slug, texts, revisions }: PageState,
  { newPictures, alongside }: { newPictures: string[]; alongside: D1PreparedStatement[] },
) =>
  saveKeepingCopy(
    db,
    {
      kind: "page",
      subject: slug,
      body: `SELECT json_object('tr', json(tr.body), 'en', json(en.body)) FROM pages tr JOIN pages en ON en.slug = tr.slug
              WHERE tr.slug = ? AND tr.locale = 'tr' AND en.locale = 'en' AND tr.revision = ? AND en.revision = ?`,
      params: [slug, revisions.tr, revisions.en],
    },
    [
      ...LOCALES.map((locale) =>
        db
          .prepare(
            `UPDATE pages SET body = ?3, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
              WHERE slug = ?1 AND locale = ?2`,
          )
          .bind(slug, locale, JSON.stringify(texts[locale])),
      ),
      picturesAreThereStatement(db, newPictures),
      ...alongside,
    ],
  ).catch(async (error: unknown) => {
    await checkPictures(db, newPictures);
    throw error;
  });
