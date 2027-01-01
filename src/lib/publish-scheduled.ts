/** What the cron trigger does: publishes the drafts that are due, and finishes what an earlier run could not. */
import { type PostRef, type PostSaver, SaveRefused } from "./save-post.ts";

const LATE_MINUTES = 60;

interface Services {
  db: D1Database;
  /** Loaded only when there is something to do, because it brings the renderers. */
  loadSaver: () => Promise<PostSaver>;
  now: () => Date;
}

/** Marks a schedule as published, or stops the batch when another run published it or it was removed. */
const claimStatements = (db: D1Database, id: number, posts: PostRef[]) => [
  db
    .prepare(
      `INSERT INTO previous_copies (kind, subject, body)
       SELECT 'post', '', NULL WHERE NOT EXISTS (SELECT 1 FROM schedules WHERE id = ?1 AND state = 'waiting')`,
    )
    .bind(id),
  db
    .prepare("UPDATE schedules SET state = 'published', reason = NULL, share_images = ?2, clear_pages = 1 WHERE id = ?1")
    .bind(id, JSON.stringify(posts.map((post) => post.id))),
];

async function publishDue({ db, loadSaver, now }: Services): Promise<void> {
  const time = now();
  await db
    .prepare(
      `UPDATE schedules SET state = 'missed', reason = 'It was more than an hour late.' || coalesce(' ' || reason, '')
        WHERE state = 'waiting' AND publish_at < ?1`,
    )
    .bind(new Date(time.valueOf() - LATE_MINUTES * 60_000).toISOString())
    .run();
  const { results } = await db
    .prepare("SELECT id, posts FROM schedules WHERE state = 'waiting' AND publish_at <= ?1 ORDER BY publish_at, id")
    .bind(time.toISOString())
    .all<{ id: number; posts: string }>();
  for (const { id, posts: json } of results) {
    const posts = JSON.parse(json) as PostRef[];
    try {
      await (await loadSaver()).publish(posts, claimStatements(db, id, posts));
    } catch (error) {
      console.error(error);
      await keepReason(db, id, error);
    }
  }
}

/**
 * A refusal is final, and any other error is tried again. Changes nothing when the posts were published after all,
 * by another run or by a save that reported an error, because the schedule is then not waiting any more.
 */
async function keepReason(db: D1Database, id: number, error: unknown): Promise<void> {
  const refused = error instanceof SaveRefused;
  const message = error instanceof Error ? error.message : String(error);
  try {
    await db
      .prepare("UPDATE schedules SET state = ?2, reason = ?3 WHERE id = ?1 AND state = 'waiting'")
      .bind(id, refused ? "refused" : "waiting", refused ? message : `Publishing failed: ${message}`)
      .run();
  } catch (failure) {
    console.error(failure);
  }
}

/** Draws the share images of published posts and clears the cached pages once. What fails is left for the next run. */
async function finishPublished({ db, loadSaver }: Services): Promise<void> {
  const { results } = await db
    .prepare("SELECT id, share_images AS shareImages, clear_pages AS clearPages FROM schedules WHERE state = 'published' ORDER BY id")
    .all<{ id: number; shareImages: string; clearPages: number }>();
  if (results.length === 0) return;
  const saver = await loadSaver();
  const waiting: { id: number; shareImages: number[] }[] = [];
  let pagesAreOld = results.some(({ clearPages }) => clearPages === 1);
  for (const { id, shareImages } of results) {
    const failed: number[] = [];
    for (const post of JSON.parse(shareImages) as number[]) {
      const outcome = await saver.drawShareImage(post);
      if (outcome === "failed") failed.push(post);
      if (outcome === "done") pagesAreOld = true;
    }
    waiting.push({ id, shareImages: failed });
  }
  const clearAgain = pagesAreOld && (await saver.clearPages()) === "failed";
  await db.batch([
    ...waiting.map(({ id, shareImages }) =>
      db
        .prepare("UPDATE schedules SET share_images = ?2, clear_pages = ?3 WHERE id = ?1")
        .bind(id, JSON.stringify(shareImages), Number(clearAgain)),
    ),
    db.prepare("DELETE FROM schedules WHERE state = 'published' AND share_images = '[]' AND clear_pages = 0"),
  ]);
}

export async function publishScheduled(services: Services): Promise<void> {
  await publishDue(services);
  await finishPublished(services);
}
