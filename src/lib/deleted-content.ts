/** The list of deleted content. What it said is in its last previous copy, and its rows are gone. */
import type { Locale } from "~/i18n";

export interface Deleted {
  kind: "post" | "topic" | "tag";
  /** What the previous copies of it are kept under. */
  subject: string;
  /** Where it was when it was deleted. For a post with its language. */
  address: string;
  revision: number;
  copy: number;
  /** Readers saw it at some time. Not known for a tag, and then false. */
  wasPublished: boolean;
  /** What it said, as in the previous copy. */
  body: string;
  deletedAt: string;
}

const DELETED = `SELECT d.kind, d.subject, d.address, d.revision, d.copy, d.was_published AS wasPublished, c.body, c.created_at AS deletedAt
  FROM deleted_content d JOIN previous_copies c ON c.id = d.copy`;

type Row = Omit<Deleted, "wasPublished"> & { wasPublished: number };

const toDeleted = (row: Row): Deleted => ({ ...row, wasPublished: row.wasPublished === 1 });

/** Newest first. */
export async function listDeleted(db: D1Database): Promise<Deleted[]> {
  const { results } = await db.prepare(`${DELETED} ORDER BY d.copy DESC`).all<Row>();
  return results.map(toDeleted);
}

/** The deleted posts that have these words in their text or as their share image, newest first. */
export async function listDeletedPostsWith(db: D1Database, words: string): Promise<Deleted[]> {
  const { results } = await db
    .prepare(`${DELETED} WHERE d.kind = 'post' AND instr(c.body, ?1) ORDER BY d.copy DESC`)
    .bind(words)
    .all<Row>();
  return results.map(toDeleted);
}

/** What was deleted with this as its last copy. */
export async function findDeleted(db: D1Database, copy: number): Promise<Deleted | undefined> {
  const row = await db.prepare(`${DELETED} WHERE d.copy = ?1`).bind(copy).first<Row>();
  return row ? toDeleted(row) : undefined;
}

/** The deleted post that readers saw at this address. No other post may have it. */
export async function deletedPostSeenAt(db: D1Database, locale: Locale, slug: string): Promise<Deleted | undefined> {
  const row = await db
    .prepare(`${DELETED} WHERE d.kind = 'post' AND d.address = ?1 AND d.was_published = 1`)
    .bind(`${locale}/${slug}`)
    .first<Row>();
  return row ? toDeleted(row) : undefined;
}

/** Stops the batch, with an empty previous copy, when readers saw a deleted post at this address. */
export const addressIsFreeStatement = (db: D1Database, locale: Locale, slug: string) =>
  db
    .prepare(
      `INSERT INTO previous_copies (kind, subject, body)
       SELECT 'post', '', NULL WHERE EXISTS
         (SELECT 1 FROM deleted_content WHERE kind = 'post' AND address = ?1 AND was_published = 1)`,
    )
    .bind(`${locale}/${slug}`);

/** Puts a post on the list with its last previous copy, before its row goes. */
export const listDeletedPostStatement = (db: D1Database, id: number) =>
  db
    .prepare(
      `INSERT INTO deleted_content (kind, subject, address, revision, copy, was_published)
       SELECT 'post', ?2, locale || '/' || slug, revision,
              (SELECT max(id) FROM previous_copies WHERE kind = 'post' AND subject = ?2), first_published_at IS NOT NULL
         FROM posts WHERE id = ?1`,
    )
    .bind(id, String(id));

/** Puts a tag or topic on the list with its last previous copy, and returns that copy. */
export const listDeletedStatement = (
  db: D1Database,
  { kind, subject, address, revision, wasPublished }: Pick<Deleted, "subject" | "address" | "revision" | "wasPublished"> & { kind: "tag" | "topic" },
) =>
  db
    .prepare(
      `INSERT INTO deleted_content (kind, subject, address, revision, copy, was_published)
       VALUES (?1, ?2, ?3, ?4, (SELECT max(id) FROM previous_copies WHERE kind = ?1 AND subject = ?2), ?5) RETURNING copy`,
    )
    .bind(kind, subject, address, revision, Number(wasPublished));

/** Takes content off the list, or stops the batch, with an empty previous copy, when it is not on it any more. */
export const takeOffListStatements = (db: D1Database, { kind, copy }: Deleted) => [
  db
    .prepare(
      `INSERT INTO previous_copies (kind, subject, body)
       SELECT ?1, '', NULL WHERE NOT EXISTS (SELECT 1 FROM deleted_content WHERE copy = ?2)`,
    )
    .bind(kind, copy),
  db.prepare("DELETE FROM deleted_content WHERE copy = ?1").bind(copy),
];
