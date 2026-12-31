/** Deletes drafts after the owner's yes, and brings them back at once. */
import { findDeleted, listDeleted } from "~/lib/deleted-content";
import { type PostRef, type PostSaver, SaveRefused } from "~/lib/save-post";
import { getPost } from "./content.ts";
import { addressOf, findPost, type PostAddress } from "./post-changes.ts";

export type Deletion = { kind: "delete post"; post: PostRef };

export type AppliedDeletion = Awaited<ReturnType<ReturnType<typeof createDeleting>["apply"]>>;

export function createDeleting(db: D1Database, loadSaver: () => Promise<PostSaver>) {
  return {
    /** What would be deleted, and what follows from it. Changes nothing. */
    async plan(address: PostAddress) {
      const { id, revision, status } = await findPost(db, address);
      if (status === "published") {
        throw new SaveRefused("invalid", `${addressOf(address)} is published. Take it back to draft first, with propose_post_change.`);
      }
      const deletion: Deletion = { kind: "delete post", post: { id, revision } };
      return {
        deletion,
        shown: {
          deletes: await getPost(db, address.locale, address.slug),
          note: "It goes out of every list, and its share image goes too. The counterpart stays as it is. bring_back restores the draft.",
        },
      };
    },

    /** `alongside` is saved with it, or not at all. */
    async apply({ post }: Deletion, alongside: D1PreparedStatement[]) {
      const { address, ...outcome } = await (await loadSaver()).deleteDraft(post, alongside);
      return {
        kind: "deleted post" as const, post: address, ...outcome,
        ...(outcome.shareImage === "failed" ? { next: "The share image is still there. To remove it, bring the draft back and delete it again." } : {}),
      };
    },

    async list() {
      return (await listDeleted(db)).map(({ copy, deletedAt, kind, address, wasPublished, body }) => ({
        copy,
        deletedAt: `${deletedAt.replace(" ", "T")}Z`,
        kind,
        address,
        title: (JSON.parse(body) as { title?: string }).title,
        wasPublished,
      }));
    },

    /** Restores what was deleted with this previous copy. `newSlug` is for when its address is taken. */
    async bringBack(copy: number, newSlug?: string) {
      const deleted = await findDeleted(db, copy);
      if (deleted?.kind !== "post") {
        throw new SaveRefused("missing", `Nothing deleted has the copy ${copy}. See list_previous_copies with "deleted".`);
      }
      return (await loadSaver()).bringBack(deleted, newSlug);
    },
  };
}
