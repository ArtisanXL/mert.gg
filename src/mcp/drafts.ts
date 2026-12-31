/** What the MCP tools do to drafts. Nothing here changes what readers see. */
import { type Locale, LOCALES, otherLocale } from "~/i18n";
import { type NewDraft, type PostChange, type PostRef, type PostSaver, SaveRefused, type SavedPost } from "~/lib/save-post";
import { getCounterpart, type Status } from "./content.ts";

export type DraftText = Omit<NewDraft, "tags" | "translationKey">;
export type DraftChange = Omit<PostChange, "status" | "translationKey"> & {
  /** Slug of the post in the other language. Null unlinks. */
  counterpart?: string | null;
};

interface Found extends PostRef {
  status: Status;
  translationKey: string | null;
}

const address = (locale: Locale, slug: string) => `${locale}/${slug}`;

export function createDraftTools(db: D1Database, saver: PostSaver) {
  async function find(locale: Locale, slug: string): Promise<Found> {
    const post = await db
      .prepare("SELECT id, revision, status, translation_key AS translationKey FROM posts WHERE locale = ? AND slug = ?")
      .bind(locale, slug)
      .first<Found>();
    if (!post) throw new SaveRefused("missing", `There is no post ${address(locale, slug)}. See list_posts.`);
    return post;
  }

  /** The key that links to a post. When it has none yet, `finish` gives it the new one, after the other side is saved. */
  async function linkTo(locale: Locale, slug: string): Promise<{ key: string; finish: () => Promise<unknown> }> {
    const post = await find(locale, slug);
    if (post.translationKey) return { key: post.translationKey, finish: async () => {} };
    if (post.status === "published") {
      throw new SaveRefused(
        "invalid",
        `${address(locale, slug)} is published and not linked to any post. Linking it would change what readers see, and that can't be done yet.`,
      );
    }
    const key = crypto.randomUUID();
    return { key, finish: () => saver.change(post, { translationKey: key }, { revised: false }) };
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
      const saved = await saver.createDrafts(
        drafts.map(({ locale, text }) => ({ locale, draft: { ...text, tags, translationKey } })),
      );
      await link?.finish();
      return saved;
    },

    async edit(
      { locale, slug, revision }: { locale: Locale; slug: string; revision: number },
      { counterpart, ...fields }: DraftChange,
      { typo }: { typo: boolean },
    ): Promise<SavedPost> {
      const post = await find(locale, slug);
      if (post.status === "published") {
        throw new SaveRefused("invalid", `${address(locale, slug)} is published. Only drafts can be edited for now.`);
      }
      const link = counterpart ? await linkTo(otherLocale(locale), counterpart) : undefined;
      const translationKey = counterpart === null ? null : link?.key;
      const saved = await saver.change({ id: post.id, revision }, { ...fields, translationKey }, { revised: !typo });
      await link?.finish();
      return saved;
    },

    /** What to tell about the other language after a post was saved. */
    async reminder({ locale, slug }: Pick<SavedPost, "locale" | "slug">): Promise<string> {
      const counterpart = await getCounterpart(db, locale, slug);
      return counterpart
        ? `The counterpart ${address(counterpart.locale, counterpart.slug)} (${counterpart.status}) was not changed. Check if it needs the same change.`
        : `${address(locale, slug)} has no counterpart in ${otherLocale(locale)}.`;
    },
  };
}
