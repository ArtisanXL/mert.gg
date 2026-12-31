/** Keeps a post or topic from being saved with a tag that is not there. */
import { SaveRefused } from "./save-post.ts";

/** Mistakes in the tags that a post or topic names, for the person who asked. */
export async function missingTagProblems(db: D1Database, tags: string[]): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT value AS slug FROM json_each(?1) WHERE value NOT IN (SELECT slug FROM tags) ORDER BY key")
    .bind(JSON.stringify(tags))
    .all<{ slug: string }>();
  return results.map(({ slug }) => `tag "${slug}" does not exist`);
}

/** Stops the batch, with an empty previous copy, when a tag was deleted since it was checked. */
export const tagsExistStatement = (db: D1Database, tags: string[]) =>
  db
    .prepare(
      `INSERT INTO previous_copies (kind, subject, body)
       SELECT 'tag', '', NULL WHERE EXISTS (SELECT 1 FROM json_each(?1) WHERE value NOT IN (SELECT slug FROM tags))`,
    )
    .bind(JSON.stringify(tags));

/** After a batch was stopped: says so when a missing tag was the reason. */
export async function refuseMissingTags(db: D1Database, tags: string[]): Promise<void> {
  const problems = await missingTagProblems(db, tags);
  if (problems.length > 0) throw new SaveRefused("invalid", problems.join(", "));
}
