/**
 * Drafts that the owner has approved for publishing at a set time.
 *
 * A schedule holds one or two posts at the revision that was approved. Saving one of them in any other way removes
 * it in the same batch. Once its posts are published it stays until their share images are drawn and the cached
 * pages are cleared. One that was refused or missed stays too, to say why.
 */
import { type PostRef, SaveRefused } from "./save-post.ts";

const TIME_ZONE = "Europe/Istanbul";

const wallClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const inWords = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, hourCycle: "h23", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
});

/** What a clock in Istanbul shows, such as `2026-06-05T09:00`. */
function toLocalTime(time: Date): string {
  const part = Object.fromEntries(wallClock.formatToParts(time).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

/** A time as the owner reads it, with the day of the week. */
export const timeInWords = (time: Date | string): string => `${inWords.format(new Date(time))} in Istanbul`;

/** Reads a local time in Istanbul, such as `2026-06-05T09:00`. */
export function readLocalTime(local: string): Date {
  const mistake = new SaveRefused("invalid", `"${local}" is not a time in Istanbul. Write it as 2026-06-05T09:00, without an offset.`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw mistake;
  const asUtc = Date.parse(`${local}Z`);
  if (Number.isNaN(asUtc)) throw mistake;
  const offset = Date.parse(`${toLocalTime(new Date(asUtc))}Z`) - asUtc;
  const time = new Date(asUtc - offset);
  if (toLocalTime(time) !== local) throw mistake;
  return time;
}

/** Refuses a time that has passed or is more than a year ahead. */
export function checkTime(time: Date, now: Date): void {
  if (time <= now) throw new SaveRefused("invalid", `${timeInWords(time)} has passed. Choose a later time.`);
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 1);
  if (time > latest) throw new SaveRefused("invalid", `${timeInWords(time)} is more than a year ahead.`);
}

/** SQL condition in a query on `schedules`: it has one of the posts in `ids`, a JSON list in the query. */
const hasPost = (ids: string) =>
  `EXISTS (SELECT 1 FROM json_each(schedules.posts) scheduled WHERE json_extract(scheduled.value, '$.id') IN (SELECT value FROM json_each(${ids})))`;

/** A schedule that was removed, and the addresses of its posts as JSON. */
export interface RemovedSchedule {
  publishAt: string;
  state: string;
  posts: string;
}

/**
 * Removes the schedules of these posts, and returns them. It goes before the statements that change or delete a
 * post, because it reads the addresses. What is still to be done for published posts stays.
 */
export const removeSchedulesStatement = (db: D1Database, ids: number[]) =>
  db
    .prepare(
      `DELETE FROM schedules WHERE state <> 'published' AND ${hasPost("?1")}
       RETURNING publish_at AS publishAt, state,
         (SELECT json_group_array(p.locale || '/' || p.slug ORDER BY scheduled.key)
            FROM json_each(posts) scheduled JOIN posts p ON p.id = json_extract(scheduled.value, '$.id')) AS posts`,
    )
    .bind(JSON.stringify(ids));

/** Says which posts are not going to be published any more. Nothing for a schedule that had already failed. */
export function unscheduled(removed: RemovedSchedule[]): { unscheduled?: string } {
  const gone = removed.filter(({ state }) => state === "waiting").map(
    ({ publishAt, posts }) => `${(JSON.parse(posts) as string[]).join(" and ")} will not be published on ${timeInWords(publishAt)} any more.`,
  );
  return gone.length > 0 ? { unscheduled: gone.join(" ") } : {};
}

/**
 * Stores a schedule in place of earlier ones, or nothing when a post is not a draft at that revision any more.
 * `alongside` is saved with it, or not at all.
 */
export async function addSchedule(
  db: D1Database,
  { posts, publishAt }: { posts: PostRef[]; publishAt: string },
  alongside: D1PreparedStatement[],
) {
  const wanted = JSON.stringify(posts);
  const [removed] = await db
    .batch<RemovedSchedule>([
      removeSchedulesStatement(db, posts.map(({ id }) => id)),
      db
        .prepare(
          `INSERT INTO previous_copies (kind, subject, body)
           SELECT 'post', '', NULL WHERE EXISTS (SELECT 1 FROM json_each(?1) wanted WHERE NOT EXISTS
             (SELECT 1 FROM posts p WHERE p.status = 'draft' AND p.id = json_extract(wanted.value, '$.id')
                 AND p.revision = json_extract(wanted.value, '$.revision')))`,
        )
        .bind(wanted),
      db.prepare("INSERT INTO schedules (publish_at, posts) VALUES (?1, ?2)").bind(publishAt, wanted),
      ...alongside,
    ])
    .catch((error: unknown) => {
      if (error instanceof Error && error.message.includes("previous_copies.body")) {
        throw new SaveRefused("changed", "A draft was changed in the meantime. Read it again and propose the schedule again.");
      }
      throw error;
    });
  return unscheduled(removed!.results);
}

/** Takes the schedule of a draft away, or the note that says why it was not published. */
export async function cancelSchedule(db: D1Database, { id, address }: { id: number; address: string }) {
  const [removed] = (await removeSchedulesStatement(db, [id]).all<RemovedSchedule>()).results;
  if (!removed) throw new SaveRefused("missing", `${address} has no schedule. See list_posts.`);
  return { cancelled: { time: timeInWords(removed.publishAt), posts: JSON.parse(removed.posts) as string[] } };
}

/** SQL for the schedule of a post as JSON, in a query on `posts p`. Null when it has none. */
export const SCHEDULE_JSON = `(SELECT json_object('publishAt', publish_at, 'state', state, 'reason', reason)
  FROM schedules WHERE state <> 'published' AND ${hasPost("json_array(p.id)")})`;

/** What the list of posts says about a schedule. */
export function toShownSchedule(json: string) {
  const { publishAt, state, reason } = JSON.parse(json) as { publishAt: string; state: string; reason: string | null };
  const time = timeInWords(publishAt);
  return state === "waiting"
    ? { publishes: time, ...(reason ? { lastTry: reason } : {}) }
    : { notPublished: time, reason };
}
