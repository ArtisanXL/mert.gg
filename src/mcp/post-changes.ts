/** Turns what Claude asks for into a change that `save-post.ts` understands. */
import { type Locale, otherLocale } from "~/i18n";
import { type PostChange, type PostRef, SaveRefused, type Status } from "~/lib/save-post";

export interface Replacement {
  find: string;
  replaceWith: string;
}

export type WantedChange = Omit<PostChange, "status" | "translationKey"> & {
  /** Slug of the post in the other language. Null unlinks. */
  counterpart?: string | null;
  /** Changes inside the text, in place of a whole new one. */
  replacements?: Replacement[];
};

export interface PostAddress {
  locale: Locale;
  slug: string;
}

interface Found extends PostRef {
  status: Status;
  translationKey: string | null;
  markdown: string;
}

export const addressOf = ({ locale, slug }: PostAddress) => `${locale}/${slug}`;

export const noPost = (address: PostAddress) => `There is no post ${addressOf(address)}. See list_posts.`;

/** Each text to find has to be there exactly once, so that nothing else changes. */
function replaceInText(markdown: string, replacements: Replacement[]): string {
  return replacements.reduce((text, { find, replaceWith }) => {
    const parts = find === "" ? [] : text.split(find);
    if (parts.length !== 2) {
      const times = Math.max(parts.length - 1, 0);
      throw new SaveRefused("invalid", `The text to find has to be in the post exactly once, but is there ${times} times: ${JSON.stringify(find)}`);
    }
    return parts.join(replaceWith);
  }, markdown);
}

export async function findPost(db: D1Database, address: PostAddress): Promise<Found> {
  const post = await db
    .prepare("SELECT id, revision, status, translation_key AS translationKey, content_md AS markdown FROM posts WHERE locale = ? AND slug = ?")
    .bind(address.locale, address.slug)
    .first<Found>();
  if (!post) throw new SaveRefused("missing", noPost(address));
  return post;
}

/**
 * The key that links to a post. When the post has none yet it is returned too, to be saved with the other one.
 * `approved` says that the owner sees the change first, so it may be one that readers notice.
 */
export async function linkTo(
  db: D1Database,
  address: PostAddress,
  { approved }: { approved: boolean },
): Promise<{ key: string; counterpart?: PostRef }> {
  const post = await findPost(db, address);
  if (post.translationKey) return { key: post.translationKey };
  if (post.status === "published" && !approved) {
    throw new SaveRefused(
      "invalid",
      `${addressOf(address)} is published and not linked to any post. Linking it changes what readers see: use propose_post_change on it, with the other post as its counterpart.`,
    );
  }
  return { key: crypto.randomUUID(), counterpart: { id: post.id, revision: post.revision } };
}

export async function toPostChange(
  db: D1Database,
  { locale, markdown }: { locale: Locale; markdown: string },
  { counterpart, replacements, ...fields }: WantedChange,
  approval: { approved: boolean },
): Promise<{ change: PostChange; counterpart?: PostRef }> {
  if (replacements) {
    if (fields.markdown !== undefined) throw new SaveRefused("invalid", 'Give either "markdown" or "replacements", not both.');
    fields.markdown = replaceInText(markdown, replacements);
  }
  const link = counterpart ? await linkTo(db, { locale: otherLocale(locale), slug: counterpart }, approval) : undefined;
  return {
    change: { ...fields, translationKey: counterpart === null ? null : link?.key },
    counterpart: link?.counterpart,
  };
}
