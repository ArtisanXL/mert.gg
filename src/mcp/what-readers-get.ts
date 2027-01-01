/** Everything that publishing a post would put out, for the owner to see before saying yes. */
import { type Address, isOnSite, readFormattedText } from "~/lib/formatted-text";
import type { Rendered } from "~/lib/markdown";
import type { PostState, Status } from "~/lib/save-post";
import { TAGS_ON_IMAGE } from "~/lib/share-image";

/** The post in the other language, such as `tr/ornek-yazi`. */
export interface Counterpart {
  address: string;
  status: Status;
}

/** An address as the owner sees it: a path on the site, a whole address elsewhere. */
export const toText = (address: Address) => {
  const { written, url } = address;
  if (!url) return written;
  return isOnSite(address) ? url.pathname + url.search : url.href;
};

const unique = (texts: string[]) => [...new Set(texts)];

export async function whatReadersGet(
  db: D1Database,
  post: PostState,
  { html, rawHtml }: Rendered,
  counterpart: Counterpart | null,
) {
  const { results } = await db
    .prepare(
      `SELECT t.label_${post.locale === "tr" ? "tr" : "en"} AS name
         FROM json_each(?1) tag JOIN tags t ON t.slug = tag.value ORDER BY tag.key`,
    )
    .bind(JSON.stringify(post.tags))
    .all<{ name: string }>();
  const tags = results.map(({ name }) => name);
  const { links, pictures } = readFormattedText(html, post);
  return {
    title: post.title,
    description: post.description,
    tags,
    counterpart,
    shareImage: post.image ? { address: post.image } : { drawnWith: { title: post.title, tags: tags.slice(0, TAGS_ON_IMAGE) } },
    pictures: pictures.map((picture) => ({ address: toText(picture), description: picture.description })),
    linksToOtherSites: unique(links.filter((link) => !isOnSite(link)).map(toText)),
    rawHtml: unique(rawHtml),
    canonical: post.canonical,
    noindex: post.noindex,
  };
}
