/** Deletes drafts and pictures after the owner's yes, and brings drafts back at once. */
import { findDeleted, listDeleted, listDeletedPostsWith } from "~/lib/deleted-content";
import { PICTURE_FOLDER } from "~/lib/picture-use";
import type { Pictures } from "~/lib/pictures";
import { type PostRef, type PostSaver, SaveRefused } from "~/lib/save-post";
import { getPost } from "./content.ts";
import { addressOf, findPost, type PostAddress } from "./post-changes.ts";

export type Deletion = { kind: "delete post"; post: PostRef } | { kind: "delete picture"; picture: string };

/** What the owner wants to delete: one of these. */
export type Unwanted = { post: PostAddress } | { picture: string };

const PICTURE_NOTE =
  "A deleted picture can't be brought back. Browsers that opened it may keep it for a day, and after a rollback of the Worker Cloudflare may show it for up to a week.";

const titleOf = (body: string) => (JSON.parse(body) as { title?: string }).title;

export type AppliedDeletion = Awaited<ReturnType<ReturnType<typeof createDeleting>["apply"]>>;

export function createDeleting(db: D1Database, loadSaver: () => Promise<PostSaver>, pictures: Pictures) {
  async function planPost(address: PostAddress) {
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
  }

  async function planPicture(address: string) {
    const picture = await pictures.findUnused(address);
    const deletedPosts = await listDeletedPostsWith(db, address.slice(PICTURE_FOLDER.length));
    const deletion: Deletion = { kind: "delete picture", picture: address };
    return {
      deletion,
      shown: {
        deletes: picture,
        deletedPostsWithIt: deletedPosts.map(({ address, copy, body }) => ({ address, title: titleOf(body), copy })),
        note: PICTURE_NOTE,
      },
    };
  }

  async function deletePost(post: PostRef, alongside: D1PreparedStatement[]) {
    const { address, ...outcome } = await (await loadSaver()).deleteDraft(post, alongside);
    return {
      kind: "deleted post" as const, post: address, ...outcome,
      ...(outcome.shareImage === "failed" ? { next: "The share image is still there. To remove it, bring the draft back and delete it again." } : {}),
    };
  }

  async function deletePicture(picture: string, alongside: D1PreparedStatement[]) {
    const { clearPages } = await loadSaver();
    const outcome = await pictures.delete(picture, { clearPages, alongside });
    return {
      kind: "deleted picture" as const, picture, ...outcome,
      ...(outcome.record === "done" ? {} : { next: "The picture is not gone yet. Apply the same proposal again, or a new one, to go on from the step that failed." }),
    };
  }

  return {
    /** What would be deleted, and what follows from it. Changes nothing. */
    plan: (unwanted: Unwanted) => ("post" in unwanted ? planPost(unwanted.post) : planPicture(unwanted.picture)),

    /** `alongside` is saved with it, or not at all. For a picture that is when the last step is done. */
    apply: (deletion: Deletion, alongside: D1PreparedStatement[]) =>
      deletion.kind === "delete post" ? deletePost(deletion.post, alongside) : deletePicture(deletion.picture, alongside),

    async list() {
      return (await listDeleted(db)).map(({ copy, deletedAt, kind, address, wasPublished, body }) => ({
        copy,
        deletedAt: `${deletedAt.replace(" ", "T")}Z`,
        kind,
        address,
        title: titleOf(body),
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
