/** What the MCP tools do to drafts. Nothing here changes what readers see. */
import { type Locale, LOCALES, otherLocale } from "~/i18n";
import { type NewDraft, type PostChange, type PostRef, type PostSaver, SaveRefused, type SavedPost, type Status } from "~/lib/save-post";
import { getCounterpart } from "./content.ts";

export type DraftText = Omit<NewDraft, "tags" | "translationKey">;
export type DraftChange = Omit<PostChange, "status" | "translationKey"> & {
  /** Slug of the post in the other language. Null unlinks. */
  counterpart?: string | null;
  /** Changes inside the text, in place of a whole new one. */
  replacements?: Replacement[];
};

export interface Replacement {
  find: string;
  replaceWith: string;
}

interface Found extends PostRef {
  status: Status;
  translationKey: string | null;
  markdown: string;
}

const address = (locale: Locale, slug: string) => `${locale}/${slug}`;

/** Each text to find has to be there exactly once, so that nothing else changes. */
export function replaceInText(markdown: string, replacements: Replacement[]): string {
  return replacements.reduce((text, { find, replaceWith }) => {
    const parts = find === "" ? [] : text.split(find);
    if (parts.length !== 2) {
      const times = Math.max(parts.length - 1, 0);
      throw new SaveRefused("invalid", `The text to find has to be in the post exactly once, but is there ${times} times: ${JSON.stringify(find)}`);
    }
    return parts.join(replaceWith);
  }, markdown);
}

export function createDraftTools(db: D1Database, loadSaver: () => Promise<PostSaver>) {
  async function find(locale: Locale, slug: string): Promise<Found> {
    const post = await db
      .prepare("SELECT id, revision, status, translation_key AS translationKey, content_md AS markdown FROM posts WHERE locale = ? AND slug = ?")
      .bind(locale, slug)
      .first<Found>();
    if (!post) throw new SaveRefused("missing", `There is no post ${address(locale, slug)}. See list_posts.`);
    return post;
  }

  /** The key that links to a post. When the post has none yet it is returned too, to be saved with the new one. */
  async function linkTo(locale: Locale, slug: string): Promise<{ key: string; counterpart?: PostRef }> {
    const post = await find(locale, slug);
    if (post.translationKey) return { key: post.translationKey };
    if (post.status === "published") {
      throw new SaveRefused(
        "invalid",
        `${address(locale, slug)} is published and not linked to any post. Linking it would change what readers see, and that can't be done yet.`,
      );
    }
    return { key: crypto.randomUUID(), counterpart: post };
  }

  return {
    async create({ tags, counterpart, ...texts }: Partial<Record<Locale, DraftText>> & { tags?: string[]; counterpart?: string }): Promise<SavedPost[]> {
      const drafts = LOCALES.flatMap((locale) => {
        const text = texts[locale];
        return text ? [{ locale, text }] : [];
      });
      const [first, second] = drafts;
      if (!first) throw new SaveRefused("invalid", "Give the text in at least one language.");
      if (second && counterpart !== undefined) {
        throw new SaveRefused("invalid", "Two new drafts are each other's counterpart. Leave out \"counterpart\".");
      }
      const link = counterpart === undefined ? undefined : await linkTo(otherLocale(first.locale), counterpart);
      const translationKey = second ? crypto.randomUUID() : (link?.key ?? null);
      return (await loadSaver()).createDrafts(
        drafts.map(({ locale, text }) => ({ locale, draft: { ...text, tags, translationKey } })),
        { counterpart: link?.counterpart },
      );
    },

    async edit(
      { locale, slug, revision }: { locale: Locale; slug: string; revision: number },
      { counterpart, replacements, ...fields }: DraftChange,
      { typo }: { typo: boolean },
    ): Promise<SavedPost> {
      const post = await find(locale, slug);
      if (post.status === "published") {
        throw new SaveRefused("invalid", `${address(locale, slug)} is published. Only drafts can be edited for now.`);
      }
      if (replacements) {
        if (fields.markdown !== undefined) throw new SaveRefused("invalid", 'Give either "markdown" or "replacements", not both.');
        fields.markdown = replaceInText(post.markdown, replacements);
      }
      const link = counterpart ? await linkTo(otherLocale(locale), counterpart) : undefined;
      const translationKey = counterpart === null ? null : link?.key;
      return (await loadSaver()).change(
        { id: post.id, revision },
        { ...fields, translationKey },
        { revised: !typo, counterpart: link?.counterpart },
      );
    },

    /** What to tell about the other language after a post was saved. */
    async reminder({ locale, slug }: Pick<SavedPost, "locale" | "slug">): Promise<string> {
      const counterpart = await getCounterpart(db, locale, slug);
      return counterpart
        ? `Check if the counterpart ${address(counterpart.locale, counterpart.slug)} (${counterpart.status}, revision ${counterpart.revision}) needs the same change.`
        : `${address(locale, slug)} has no counterpart in ${otherLocale(locale)}.`;
    },
  };
}
