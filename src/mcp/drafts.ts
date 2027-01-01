/** What the MCP tools do to drafts. Nothing here changes what readers see. */
import { type Locale, LOCALES, otherLocale } from "~/i18n";
import { type NewDraft, type PostSaver, SaveRefused, type SavedPost } from "~/lib/save-post";
import { cancelSchedule } from "~/lib/schedules";
import { getCounterpart } from "./content.ts";
import { addressOf, findPost, linkTo, type PostAddress, toPostChange, type WantedChange } from "./post-changes.ts";

export type DraftText = Omit<NewDraft, "tags" | "translationKey">;

export function createDraftTools(db: D1Database, loadSaver: () => Promise<PostSaver>) {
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
      const link =
        counterpart === undefined
          ? undefined
          : await linkTo(db, { locale: otherLocale(first.locale), slug: counterpart }, { approved: false });
      const translationKey = second ? crypto.randomUUID() : (link?.key ?? null);
      return (await loadSaver()).createDrafts(
        drafts.map(({ locale, text }) => ({ locale, draft: { ...text, tags, translationKey } })),
        { counterpart: link?.counterpart },
      );
    },

    async edit(
      { revision, ...address }: PostAddress & { revision: number },
      wanted: WantedChange,
      { typo }: { typo: boolean },
    ): Promise<SavedPost> {
      const post = await findPost(db, address);
      if (post.status === "published") {
        throw new SaveRefused("invalid", `${addressOf(address)} is published. Use propose_post_change.`);
      }
      const { change, counterpart } = await toPostChange(db, { ...address, markdown: post.markdown }, wanted, { approved: false });
      return (await loadSaver()).change({ id: post.id, revision }, change, { revised: !typo, counterpart });
    },

    /** Takes the schedule of a draft away, and with it the note on why it was not published. */
    async cancelSchedule(address: PostAddress) {
      const { id } = await findPost(db, address);
      return cancelSchedule(db, { id, address: addressOf(address) });
    },

    /** What to tell about the other language after a post was saved. */
    async reminder({ locale, slug }: PostAddress): Promise<string> {
      const counterpart = await getCounterpart(db, locale, slug);
      return counterpart
        ? `Check if the counterpart ${addressOf(counterpart)} (${counterpart.status}, revision ${counterpart.revision}) needs the same change.`
        : `${addressOf({ locale, slug })} has no counterpart in ${otherLocale(locale)}.`;
    },
  };
}
