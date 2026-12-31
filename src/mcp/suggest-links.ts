/** Suggests links between posts. The related posts on the site have their own rule, see `src/lib/related.ts`. */
import type { Locale } from "~/i18n";
import { BRAND, SITE } from "~/consts";
import { getPostUrl } from "~/lib/posts";
import type { Status } from "~/lib/save-post";
import type { PostAddress } from "./post-changes.ts";
import { findBestSentence, toStems } from "./words.ts";

interface PostRow {
  locale: Locale;
  slug: string;
  title: string;
  description: string;
  status: Status;
  content_md: string;
  content_html: string;
  tags: string;
}

const EACH_WAY = 3;
const WORDS_IN_REASON = 3;
const TAG_SCORE = 3;
const MAX_WORD_SCORE = 10;
const MIN_WORDS_WITHOUT_TAG = 3;

/**
 * The addresses on the site that a post links to. They come from the formatted text, where every way to write a link
 * looks the same, code is escaped and attributes are always in double quotes. A comment is matched whole, so that a
 * link in it doesn't count.
 */
function findLinks({ content_html, ...post }: PostRow): Set<string> {
  const found = content_html.matchAll(/<!--[\s\S]*?--!?>|<a(?:\s+[^\s=>"]+(?:="[^"]*")?)*?\s+href="([^"]*)"/g);
  const links = Array.from(found, ([, href]) => (href === undefined ? null : URL.parse(href, SITE.url + getPostUrl(post))));
  return new Set(links.flatMap((link) => (link?.host === BRAND ? [link.pathname.replace(/\/?$/, "/")] : [])));
}

const toPost = (row: PostRow) => ({
  ...row,
  tags: JSON.parse(row.tags) as string[],
  links: findLinks(row),
  stems: toStems([row.title, row.description, row.content_md].join("\n")),
});
type Post = ReturnType<typeof toPost>;

/** The words that at most a quarter of the published posts have. */
function findUncommon(posts: Post[]): (stem: string) => boolean {
  const published = posts.filter(({ status }) => status === "published");
  const most = Math.max(2, Math.ceil(published.length / 4));
  const counts = new Map<string, number>();
  for (const { stems } of published) {
    for (const stem of stems.keys()) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  }
  return (stem) => (counts.get(stem) ?? 0) <= most;
}

/** Undefined when there is no such post. */
export async function suggestLinks(db: D1Database, { locale, slug }: PostAddress) {
  const { results } = await db
    .prepare(
      `SELECT p.locale, p.slug, p.title, p.description, p.status, p.content_md, p.content_html,
              (SELECT json_group_array(t.slug ORDER BY pt.position)
                 FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id) AS tags
         FROM posts p WHERE p.locale = ?1 AND (p.status = 'published' OR p.slug = ?2)
        ORDER BY julianday(p.published_at) DESC, p.slug`,
    )
    .bind(locale, slug)
    .all<PostRow>();
  const posts = results.map(toPost);
  const post = posts.find((other) => other.slug === slug);
  if (!post) return undefined;

  const isUncommon = findUncommon(posts);
  const candidates = posts
    .filter((other) => other !== post)
    .map((other) => {
      const tags = post.tags.filter((tag) => other.tags.includes(tag));
      const stems = new Set([...post.stems.keys()].filter((stem) => other.stems.has(stem) && isUncommon(stem)));
      return { other, tags, stems, score: tags.length * TAG_SCORE + Math.min(stems.size, MAX_WORD_SCORE) };
    })
    .filter(({ tags, stems }) => tags.length > 0 || stems.size >= MIN_WORDS_WITHOUT_TAG)
    .sort((a, b) => b.score - a.score);

  const suggest = (direction: (other: Post) => { from: Post; to: Post }) =>
    candidates
      .map((candidate) => ({ ...candidate, ...direction(candidate.other) }))
      .filter(({ from, to }) => !from.links.has(getPostUrl(to)))
      .slice(0, EACH_WAY)
      .map(({ other, from, to, tags, stems }) => ({
        slug: other.slug,
        title: other.title,
        address: getPostUrl(other),
        ...(to.status === "draft" ? { when: "after publishing" } : {}),
        reason: {
          tags,
          words: [...from.stems].flatMap(([stem, word]) => (stems.has(stem) ? [word] : [])).slice(0, WORDS_IN_REASON),
          sentence:
            findBestSentence(from.content_md, (sentence) => [...toStems(sentence).keys()].filter((stem) => stems.has(stem)).length) ?? null,
        },
      }));

  return {
    linkTo: suggest((other) => ({ from: post, to: other })),
    linkFrom: suggest((other) => ({ from: other, to: post })),
  };
}
