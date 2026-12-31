/** Looks for what is wrong with posts before they are published. It only tells: the owner decides. */
import { LOCALES } from "~/i18n";
import { type Address, isOnSite, readFormattedText } from "~/lib/formatted-text";
import { isPicturePath } from "~/lib/picture-use";
import { getPostUrl } from "~/lib/posts";
import type { PostState } from "~/lib/save-post";
import { type FetchElsewhere, REDIRECTS } from "./fetch-picture.ts";
import { isHiddenHost } from "./host.ts";
import { addressOf } from "./post-changes.ts";
import { toPreview } from "./preview.ts";
import { type Counterpart, toText } from "./what-readers-get.ts";

const MAX_DESCRIPTION = 160;
const AT_A_TIME = 5;
const MAX_REDIRECTS = 5;
const TIMEOUT = { each: 5_000, all: 10_000 };

const IGNORED = ["mailto:", "data:"];
const GONE = [404, 410];

/** The lists that are always there, in every language. */
const LISTS = ["blog", "topics", "tags"];

const ENTRY = new RegExp(`^/(${LOCALES.join("|")})/(${LISTS.join("|")})/[^/]+/$`);

/** A post as it would be after the proposal. */
export interface PostToCheck {
  post: PostState;
  html: string;
  counterpart: Counterpart | null;
}

export interface PublishChecks {
  warnings: { post: string; address?: string; problem: string }[];
  notChecked: { post: string; address: string; reason: string }[];
}

/** What is known about an address. Undefined when it is fine. */
type Finding = { problem: string } | { reason: string } | undefined;

const normalize = (pathname: string) => (isPicturePath(pathname) ? pathname : pathname.replace(/\/?$/, "/"));

/** Looks up addresses on the site, as they would be with the given posts published. */
async function readSite(db: D1Database, posts: PostState[]): Promise<(url: URL) => Finding> {
  const [stored, tagPages, others] = await db.batch<{ address: string; status: string }>([
    db.prepare("SELECT '/' || locale || '/blog/' || slug || '/' AS address, status FROM posts"),
    db.prepare(
      `SELECT DISTINCT '/' || p.locale || '/tags/' || t.slug || '/' AS address
         FROM posts p JOIN post_tags pt ON pt.post_id = p.id JOIN tags t ON t.id = pt.tag_id WHERE p.status = 'published'`,
    ),
    db.prepare(
      `SELECT '/' || locale || '/topics/' || topic_slug || '/' AS address FROM topic_texts
       UNION ALL SELECT '/' || locale || '/' || iif(slug = 'home', '', slug || '/') FROM pages
       UNION ALL SELECT address FROM pictures WHERE deleting_since IS NULL`,
    ),
  ]);
  const isThere = new Set([
    "/",
    ...LOCALES.flatMap((locale) => LISTS.map((list) => `/${locale}/${list}/`)),
    ...stored!.results.filter(({ status }) => status === "published").map(({ address }) => address),
    ...[...tagPages!.results, ...others!.results].map(({ address }) => address),
    ...posts.flatMap((post) => [getPostUrl(post), ...post.tags.map((tag) => `/${post.locale}/tags/${tag}/`)]),
  ]);
  const allPosts = new Set(stored!.results.map(({ address }) => address));
  return ({ pathname }) => {
    const address = normalize(pathname);
    if (isThere.has(address)) return undefined;
    if (allPosts.has(address)) return { problem: "This leads to a draft, which readers can't see." };
    if (isPicturePath(address) || ENTRY.test(address)) {
      return { problem: "This leads to nothing on the site." };
    }
    return { reason: "Only posts, topics, tags, pages and pictures of the site are looked up." };
  };
}

/** Follows a link to where it ends. Every step is looked at first, so that nothing is sent to a hidden hostname or to the site itself. */
async function follow(first: URL, onSite: (url: URL) => Finding, fetchElsewhere: FetchElsewhere, timeForAll: AbortSignal): Promise<Finding> {
  let signal: AbortSignal | undefined;
  let url = first;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (isHiddenHost(url.hostname) || (isOnSite({ url }) && toPreview(url))) {
      return { problem: "This leads to a part of mert.gg that readers can't open." };
    }
    if (!["https:", "http:"].includes(url.protocol)) return { reason: `Links with ${url.protocol} can't be checked.` };
    if (isOnSite({ url })) return onSite(url);
    if (url.username || url.password) return { reason: "The address has a name or password in it." };
    if (timeForAll.aborted) return { reason: "There was no time left to check it." };
    signal ??= AbortSignal.any([timeForAll, AbortSignal.timeout(TIMEOUT.each)]);
    let response: Response;
    try {
      response = await fetchElsewhere(url.href, { redirect: "manual", signal });
    } catch {
      return { reason: `${url.hostname} did not answer${signal.aborted ? " in time" : ""}.` };
    }
    await response.body?.cancel().catch(() => {});
    if (response.ok) return undefined;
    if (GONE.includes(response.status)) return { problem: `This link is broken: ${url.hostname} answered with ${response.status}.` };
    const next = REDIRECTS.includes(response.status) ? response.headers.get("Location") : null;
    const target = next === null ? null : URL.parse(next, url);
    if (!target) return { reason: `${url.hostname} answered with ${response.status}.` };
    url = target;
  }
  return { reason: "The address leads on to others too many times." };
}

const withoutHash = (url: URL) => url.href.replace(/#.*$/, "");

/** Follows every link once, a few at a time. The keys are the addresses without what is after `#`. */
async function followAll(links: Address[], onSite: (url: URL) => Finding, fetchElsewhere: FetchElsewhere): Promise<Map<string, Finding>> {
  const findings = new Map<string, Finding>();
  const waiting = [...new Set(links.flatMap(({ url }) => (url ? [withoutHash(url)] : [])))];
  const timeForAll = AbortSignal.timeout(TIMEOUT.all);
  const work = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      findings.set(next, await follow(new URL(next), onSite, fetchElsewhere, timeForAll));
    }
  };
  await Promise.all(Array.from({ length: AT_A_TIME }, work));
  return findings;
}

function problemsOf({ post, counterpart }: PostToCheck, published: Set<string>): string[] {
  const length = [...post.description].length;
  return [
    ...(counterpart ? [] : ["The post has no counterpart in the other language."]),
    ...(counterpart?.status === "draft" && !published.has(counterpart.address)
      ? [`The counterpart ${counterpart.address} stays a draft.`]
      : []),
    ...(length > MAX_DESCRIPTION
      ? [`The description has ${length} characters. Search results cut it after about ${MAX_DESCRIPTION}.`]
      : []),
    ...(post.tags.length === 0 ? ["The post has no tags, so it is in no topic or tag list."] : []),
  ];
}

/** The posts of one call count as published for each other. */
export async function checkBeforePublishing(db: D1Database, posts: PostToCheck[], fetchElsewhere: FetchElsewhere): Promise<PublishChecks> {
  const read = posts.map((item) => {
    const { links, pictures } = readFormattedText(item.html, item.post);
    return { ...item, pictures, addresses: [...links, ...pictures].filter(({ url }) => !url || !IGNORED.includes(url.protocol)) };
  });
  const onSite = await readSite(db, posts.map(({ post }) => post));
  const findings = await followAll(read.flatMap(({ addresses }) => addresses), onSite, fetchElsewhere);
  const published = new Set(posts.map(({ post }) => addressOf(post)));

  const checks: PublishChecks = { warnings: [], notChecked: [] };
  for (const item of read) {
    const post = addressOf(item.post);
    checks.warnings.push(...problemsOf(item, published).map((problem) => ({ post, problem })));
    for (const [address, { url }] of new Map(item.addresses.map((link) => [toText(link), link]))) {
      const finding = url ? findings.get(withoutHash(url)) : { reason: "This is not an address that a browser can open." };
      if (!finding) continue;
      if ("problem" in finding) checks.warnings.push({ post, address, ...finding });
      else checks.notChecked.push({ post, address, ...finding });
    }
    const undescribed = new Set(item.pictures.filter(({ description }) => !description).map(toText));
    checks.warnings.push(
      ...[...undescribed].map((address) => ({ post, address, problem: "This picture has no description for readers who can't see it." })),
    );
  }
  return checks;
}
