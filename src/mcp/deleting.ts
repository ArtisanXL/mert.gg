/** Deletes drafts, tags, topics and pictures after the owner's yes, and brings all but pictures back. */
import { type Deleted, findDeleted, listDeleted, listDeletedPostsWith } from "~/lib/deleted-content";
import { PICTURE_FOLDER } from "~/lib/picture-use";
import type { Pictures } from "~/lib/pictures";
import { type PostRef, type PostSaver, SaveRefused } from "~/lib/save-post";
import { bringBackTag, checkUnused, deleteTag, findTag, type TagState } from "~/lib/save-tag";
import { bringBackTopic, deleteTopic, findTopic, planTopicBack, type TopicState } from "~/lib/save-topic";
import { getPost, publishedIn } from "./content.ts";
import { addressOf, findPost, type PostAddress } from "./post-changes.ts";

export type Deletion =
  | { kind: "delete post"; post: PostRef }
  | { kind: "delete tag"; tag: TagState }
  | { kind: "delete topic"; topic: Pick<TopicState, "slug" | "revision"> }
  | { kind: "delete picture"; picture: string };

/** Brings back the topic that was deleted with this previous copy. */
export type TopicReturn = { kind: "bring back topic"; copy: number };

/** Exactly one of them. */
export interface DeletionTarget {
  post?: PostAddress;
  topic?: string;
  tag?: string;
  /** Address of a stored picture. */
  picture?: string;
}

const PICTURE_NOTE =
  "A deleted picture can't be brought back. Browsers that opened it may keep it for a day, and after a rollback of the Worker Cloudflare may show it for up to a week.";

export type AppliedDeletion = Awaited<ReturnType<ReturnType<typeof createDeleting>["apply"]>>;

function titleOf({ kind, body }: Deleted) {
  const said = JSON.parse(body);
  if (kind === "topic") return { tr: said.tr.title, en: said.en.title };
  return kind === "tag" ? { tr: said.tr, en: said.en } : said.title;
}

export function createDeleting(db: D1Database, loadSaver: () => Promise<PostSaver>, pictures: Pictures) {
  async function planDraft(address: PostAddress) {
    const { id, revision, status } = await findPost(db, address);
    if (status === "published") {
      throw new SaveRefused("invalid", `${addressOf(address)} is published. Take it back to draft first, with propose_post_change.`);
    }
    return {
      deletion: { kind: "delete post", post: { id, revision } } satisfies Deletion,
      shown: {
        deletes: await getPost(db, address.locale, address.slug),
        note: "It goes out of every list, and its share image goes too. The counterpart stays as it is. bring_back restores the draft.",
      },
    };
  }

  async function planTag(slug: string) {
    const tag = await findTag(db, slug);
    await checkUnused(db, tag);
    return {
      deletion: { kind: "delete tag", tag } satisfies Deletion,
      shown: { deletes: { tag: slug, tr: tag.tr, en: tag.en }, note: "No post, draft or topic uses it. bring_back restores the tag." },
    };
  }

  async function planTopic(slug: string) {
    const { revision, slug: _, ...fields } = await findTopic(db, slug);
    const [publishedPosts] = await publishedIn(db, fields);
    return {
      deletion: { kind: "delete topic", topic: { slug, revision } } satisfies Deletion,
      shown: {
        deletes: { topic: slug, ...fields },
        publishedPosts,
        note: "Its page goes in both languages, and links to it then lead nowhere. The posts in it stay as they are. bring_back restores the topic, at the end of the order.",
      },
    };
  }

  async function planPicture(address: string) {
    const picture = await pictures.findUnused(address);
    const deletedPosts = await listDeletedPostsWith(db, address.slice(PICTURE_FOLDER.length));
    return {
      deletion: { kind: "delete picture", picture: address } satisfies Deletion,
      shown: {
        deletes: picture,
        deletedPostsWithIt: deletedPosts.map((post) => ({ address: post.address, title: titleOf(post), copy: post.copy })),
        note: PICTURE_NOTE,
      },
    };
  }

  async function findOnList(copy: number): Promise<Deleted> {
    const deleted = await findDeleted(db, copy);
    if (!deleted) throw new SaveRefused("missing", `Nothing deleted has the copy ${copy}. See list_previous_copies with "deleted".`);
    return deleted;
  }

  return {
    /** What would be deleted, and what follows from it. Changes nothing. */
    async plan({ post, topic, tag, picture }: DeletionTarget) {
      if ([post, topic, tag, picture].filter((given) => given !== undefined).length !== 1) {
        throw new SaveRefused("invalid", "Give one of post, topic, tag and picture.");
      }
      if (post) return planDraft(post);
      if (picture !== undefined) return planPicture(picture);
      return topic === undefined ? planTag(tag!) : planTopic(topic);
    },

    /** `alongside` is saved with it, or not at all. For a picture that is when the last step is done. */
    async apply(deletion: Deletion, alongside: D1PreparedStatement[]) {
      if (deletion.kind === "delete tag") {
        const { tag } = deletion;
        return { kind: "deleted tag" as const, tag: tag.slug, copy: await deleteTag(db, tag, alongside) };
      }
      if (deletion.kind === "delete topic") {
        const { topic } = deletion;
        const copy = await deleteTopic(db, topic, alongside);
        return { kind: "deleted topic" as const, topic: topic.slug, copy, pageCache: await (await loadSaver()).clearPages() };
      }
      if (deletion.kind === "delete picture") {
        const { picture } = deletion;
        const { clearPages } = await loadSaver();
        const outcome = await pictures.delete(picture, { clearPages, alongside });
        return {
          kind: "deleted picture" as const, picture, ...outcome,
          ...(outcome.record === "done" ? {} : { next: "The picture is not gone yet. Apply the same proposal again, or a new one, to go on from the step that failed." }),
        };
      }
      const { address, ...outcome } = await (await loadSaver()).deleteDraft(deletion.post, alongside);
      return {
        kind: "deleted post" as const, post: address, ...outcome,
        ...(outcome.shareImage === "failed" ? { next: "The share image is still there. To remove it, bring the draft back and delete it again." } : {}),
      };
    },

    async list() {
      return (await listDeleted(db)).map((deleted) => ({
        copy: deleted.copy,
        deletedAt: `${deleted.deletedAt.replace(" ", "T")}Z`,
        kind: deleted.kind,
        address: deleted.address,
        title: titleOf(deleted),
        ...(deleted.kind === "post" ? { wasPublished: deleted.wasPublished } : {}),
      }));
    },

    /**
     * Restores a draft or tag that was deleted with this previous copy. For a topic it only says what would come back.
     *
     * `newSlug` is for a draft whose address is taken.
     */
    async bringBack(copy: number, newSlug?: string) {
      const deleted = await findOnList(copy);
      if (deleted.kind === "post") {
        return { kind: "post" as const, ...(await (await loadSaver()).bringBack(deleted, newSlug)) };
      }
      if (newSlug !== undefined) throw new SaveRefused("invalid", "Only a draft can come back to another address.");
      if (deleted.kind === "tag") return { kind: "tag" as const, tag: await bringBackTag(db, deleted) };
      const { slug, ...fields } = await planTopicBack(db, deleted);
      const [publishedPosts] = await publishedIn(db, fields);
      return {
        kind: "topic" as const,
        change: { kind: "bring back topic", copy } satisfies TopicReturn,
        shown: { bringsBack: { topic: slug, ...fields }, publishedPosts, note: "Readers see it again, after the other topics." },
      };
    },

    /** Restores a topic after the owner's yes, and returns its address. */
    async applyTopicReturn({ copy }: TopicReturn, alongside: D1PreparedStatement[]) {
      const deleted = await findOnList(copy);
      await bringBackTopic(db, deleted, alongside);
      return deleted.address;
    },
  };
}
