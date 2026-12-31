/** What the tools do with drafts. Nothing here changes what readers see. */
import type { Locale } from "~/i18n";
import { type NewDraft, type PostChange, type PostSaver, SaveRefused } from "~/lib/save-post";
import { getPost } from "./content.ts";
import { previewPath } from "./host.ts";

export interface DraftTools {
  db: D1Database;
  loadSaver: () => Promise<PostSaver>;
  /** Where the previews are, such as `https://mcp.mert.gg`. */
  origin: string;
}

export interface Replacement {
  find: string;
  replaceWith: string;
}

type Post = NonNullable<Awaited<ReturnType<typeof getPost>>>;

const other = (locale: Locale): Locale => (locale === "tr" ? "en" : "tr");
const newKey = () => crypto.randomUUID().slice(0, 8);

async function existing(db: D1Database, locale: Locale, slug: string): Promise<Post> {
  const post = await getPost(db, locale, slug);
  if (!post) throw new SaveRefused("missing", `There is no post ${locale}/${slug}. See list_posts.`);
  return post;
}

/** The key a post shares with its counterpart. Gives the counterpart one when it has none. */
async function keyOf({ db, loadSaver }: DraftTools, locale: Locale, slug: string): Promise<string> {
  const post = await existing(db, locale, slug);
  if (post.translationKey) return post.translationKey;
  if (post.status === "published") {
    throw new SaveRefused("invalid", `${locale}/${slug} is published and not linked yet. Linking it changes what readers see.`);
  }
  const translationKey = newKey();
  await (await loadSaver()).change(post, { translationKey }, { revised: false });
  return translationKey;
}

export function applyReplacements(markdown: string, replacements: Replacement[]): string {
  return replacements.reduce((text, { find, replaceWith }) => {
    const parts = text.split(find);
    if (find === "" || parts.length !== 2) {
      const times = find === "" ? 0 : parts.length - 1;
      throw new SaveRefused("invalid", `The text to replace has to be in the post exactly once, but is there ${times} times: ${JSON.stringify(find)}`);
    }
    return parts.join(replaceWith);
  }, markdown);
}

export async function createDrafts(
  tools: DraftTools,
  { tr, en, counterpartSlug }: { tr?: NewDraft; en?: NewDraft; counterpartSlug?: string },
) {
  if (!tr && !en) throw new SaveRefused("invalid", "Give the post in Turkish, in English or in both.");
  if (tr && en && counterpartSlug) {
    throw new SaveRefused("invalid", "counterpartSlug is only for a draft in one language.");
  }
  const only: Locale = tr ? "tr" : "en";
  const translationKey =
    tr && en ? newKey() : counterpartSlug ? await keyOf(tools, other(only), counterpartSlug) : null;
  const saved = await (await tools.loadSaver()).createDrafts({
    ...(tr && { tr: { ...tr, translationKey } }),
    ...(en && { en: { ...en, translationKey } }),
  });
  return {
    drafts: saved.map(({ locale, slug, revision }) => ({
      locale, slug, revision, preview: tools.origin + previewPath(locale, slug),
    })),
    ...(translationKey === null && { reminder: `There is no counterpart in ${other(only) === "tr" ? "Turkish" : "English"} yet.` }),
  };
}

export interface DraftEdit extends Omit<PostChange, "status" | "slug" | "translationKey"> {
  newSlug?: string;
  replacements?: Replacement[];
  counterpartSlug?: string | null;
}

export async function editDraft(
  tools: DraftTools,
  { locale, slug, revision }: { locale: Locale; slug: string; revision: number },
  { newSlug, replacements, counterpartSlug, ...fields }: DraftEdit,
  { revised }: { revised: boolean },
) {
  const post = await existing(tools.db, locale, slug);
  if (post.status !== "draft") {
    throw new SaveRefused("invalid", `${locale}/${slug} is published. This tool only changes drafts.`);
  }
  if (post.revision !== revision) {
    throw new SaveRefused("changed", `${locale}/${slug} was changed in the meantime. Read it again first.`);
  }
  if (replacements && fields.markdown !== undefined) {
    throw new SaveRefused("invalid", "Give either markdown or replacements, not both.");
  }
  const change: PostChange = { ...fields, slug: newSlug };
  if (replacements) change.markdown = applyReplacements(post.markdown, replacements);
  if (counterpartSlug === null) change.translationKey = null;
  else if (counterpartSlug) change.translationKey = await keyOf(tools, other(locale), counterpartSlug);

  const saved = await (await tools.loadSaver()).change({ id: post.id, revision }, change, { revised });
  const { counterpart } = await existing(tools.db, locale, saved.slug);
  return {
    locale, slug: saved.slug, revision: saved.revision,
    preview: tools.origin + previewPath(locale, saved.slug),
    reminder: counterpart
      ? `Its counterpart ${counterpart.locale}/${counterpart.slug} (${counterpart.status}) was not changed. Does it need the same change?`
      : `There is no counterpart in ${other(locale) === "tr" ? "Turkish" : "English"} yet.`,
  };
}
