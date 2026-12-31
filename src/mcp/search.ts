/** Finds posts by the words in them. It reads every post and compares here, because there are only tens of them. */
import type { Locale } from "~/i18n";
import type { Status } from "~/lib/save-post";

interface PostRow {
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  status: Status;
  published_at: string | null;
  content_md: string;
}

/** Makes case, Turkish letters and marks not matter. The order counts: lower-casing "İ" first leaves a loose dot behind. */
const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("ı", "i").replace(/[‘’]/g, "'");

const isLetterOrDigit = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}]/u.test(character);

/** Whether a word of the folded text starts with the search word. */
function startsWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (!isLetterOrDigit(text[at - 1])) return true;
  }
  return false;
}

/** The sentences of one line of prose. A code span inside it is never split. */
function splitLine(line: string): string[] {
  const withoutCode = line.replace(/(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)/g, (code) => "x".repeat(code.length));
  const starts = [0, ...Array.from(withoutCode.matchAll(/[.?!…]\s+/g), (end) => end.index + end[0].length)];
  return starts.map((start, index) => line.slice(start, starts[index + 1]));
}

/** The sentences of a Markdown text as written. In a code block, fenced or indented, every line is one. */
function toSentences(markdown: string): string[] {
  let fence: string | undefined;
  let inList = false;
  let mayIndentCode = true;
  const sentences = markdown.split(/\r?\n/).flatMap((line) => {
    const [, marks, rest] = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marks?.startsWith(fence) && !rest!.trim()) fence = undefined;
      return [line];
    }
    if (marks && !(marks.startsWith("`") && rest!.includes("`"))) {
      fence = marks;
      return [line];
    }
    if (!line.trim()) {
      mayIndentCode = true;
      return [];
    }
    if (mayIndentCode && !inList && /^(?: {4}|\t)/.test(line)) return [line];
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    else if (mayIndentCode && /^\S/.test(line)) inList = false;
    mayIndentCode = false;
    return splitLine(line);
  });
  return sentences.map((sentence) => sentence.trim()).filter(Boolean);
}

/** The first sentence with the most search words. Without any in the text, the description if it has one, else the title. */
function findSentence(post: PostRow, words: string[]): string {
  let best = "";
  let most = 0;
  for (const sentence of toSentences(post.content_md)) {
    const folded = fold(sentence);
    const count = words.filter((word) => folded.includes(word)).length;
    if (count > most) [best, most] = [sentence, count];
  }
  if (best) return best;
  const description = fold(post.description);
  return words.some((word) => description.includes(word)) ? post.description : post.title;
}

/**
 * Where a post goes in the results, the lowest first: title, description, then the whole post, and in each of them
 * the posts where every search word starts a word before the others. Undefined when a word is missing.
 */
function rank(post: PostRow, words: string[]): number | undefined {
  const title = fold(post.title);
  const description = fold(post.description);
  const texts = [title, description, [title, description, fold(post.content_md)].join("\n")];
  const found = texts.findIndex((text) => words.every((word) => text.includes(word)));
  if (found === -1) return undefined;
  return found * 2 + (words.every((word) => startsWord(texts[found]!, word)) ? 0 : 1);
}

/** Undefined when there is no word to search for. */
export async function searchPosts(db: D1Database, query: string, filter: { locale?: Locale; status?: Status }) {
  const words = [...new Set(fold(query).split(/\s+/).filter(Boolean))];
  if (words.length === 0) return undefined;
  const { results } = await db
    .prepare(
      `SELECT locale, slug, title, description, status, published_at, content_md FROM posts
        WHERE (?1 IS NULL OR locale = ?1) AND (?2 IS NULL OR status = ?2)
        ORDER BY julianday(coalesce(published_at, created_at)) DESC, locale, slug`,
    )
    .bind(filter.locale ?? null, filter.status ?? null)
    .all<PostRow>();
  return results
    .flatMap((post) => {
      const place = rank(post, words);
      return place === undefined ? [] : [{ post, place }];
    })
    .sort((a, b) => a.place - b.place)
    .map(({ post }) => ({
      locale: post.locale,
      slug: post.slug,
      title: post.title,
      status: post.status,
      publishedAt: post.published_at,
      sentence: findSentence(post, words),
    }));
}
