/** Keeps what a tag, page or topic was before a change, and stops the change when someone else came first. */
import { SaveRefused } from "./save-post.ts";

interface Copied {
  kind: "tag" | "page" | "topic";
  subject: string;
  /** What to call it, when that is not `subject`. */
  name?: string;
  /** SQL for the content as JSON. It has to find nothing when the revision is not the one in `params`. */
  body: string;
  params: readonly (string | number)[];
}

/**
 * Saves the previous copy and the changes together, or nothing, and returns what the changes returned. When `body`
 * finds nothing the copy would be NULL, the column refuses that, and D1 undoes
 * the whole batch.
 */
export async function saveKeepingCopy(
  db: D1Database,
  { kind, subject, name = subject, body, params }: Copied,
  changes: D1PreparedStatement[],
): Promise<D1Result[]> {
  const copy = db
    .prepare(`INSERT INTO previous_copies (kind, subject, body) SELECT '${kind}', ?, (${body})`)
    .bind(subject, ...params);
  const [, ...results] = await db.batch([copy, ...changes]).catch((error: unknown) => {
    if (error instanceof Error && error.message.includes("previous_copies.body")) {
      throw new SaveRefused("changed", `The ${kind} ${name} was changed in the meantime. Propose it again.`);
    }
    throw error;
  });
  return results;
}
