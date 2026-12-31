import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, expect, it, onTestFinished } from "vitest";
import { createPictures } from "~/lib/pictures";
import { createPostSaver } from "~/lib/save-post";
import { databaseFrom, sampleDatabase } from "~/lib/test-database";
import { fakeBucket, fakeImages } from "~/lib/test-pictures";
import { createDeleting } from "~/mcp/deleting";
import { QUERIES, type Tables, toFiles } from "./files.ts";

const START = new Date("2026-06-01T10:00:00.000Z");
const picture = {
  address: "/pictures/0b0e7a4e-6f0c-4c55-9d5e-3b1f4c1f7a10.webp", width: 800, height: 600,
  fileName: 'a "photo".heic', storedAt: "2026-06-01T10:00:00.000Z",
};

let db: D1Database;
beforeEach(async () => {
  db = await sampleDatabase();
});

const saverOf = (database: D1Database) =>
  createPostSaver({
    db: database, images: { put: async () => null as never, delete: async () => {} }, render: async (markdown) => ({ html: markdown, rawHtml: [] }),
    draw: async () => new Uint8Array([1]), clearPages: async () => {}, now: () => START,
  });

async function publishedAndTakenBack(database: D1Database, slug: string) {
  const saver = saverOf(database);
  const [draft] = await saver.createDrafts([
    { locale: "en", draft: { slug, title: `About ${slug}`, description: "D", markdown: "M", tags: ["laravel", "edge"] } },
  ]);
  const live = await saver.change(draft!, { status: "published" }, { revised: false });
  return saver.change(live, { status: "draft" }, { revised: false });
}

async function filesOf(database: D1Database): Promise<Map<string, string>> {
  const tables = await Promise.all(
    Object.entries(QUERIES).map(async ([name, sql]) => [name, (await database.prepare(sql).all()).results]),
  );
  return toFiles(Object.fromEntries(tables) as Tables);
}

async function folderWith(files: Map<string, string>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "backup-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  for (const [path, text] of files) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

const backupOf = async (database: D1Database) => folderWith(await filesOf(database));
const deletingIn = (database: D1Database) =>
  createDeleting(
    database,
    async () => saverOf(database),
    createPictures({ db: database, bucket: fakeBucket().bucket, images: fakeImages({ width: 10, height: 10 }).images }),
  );
const listed = (database: D1Database) => deletingIn(database).list();

const addPicture = () =>
  db
    .prepare("INSERT INTO pictures (address, width, height, file_name, created_at, upload_link) VALUES (?1, ?2, ?3, ?4, ?5, 'secret-token')")
    .bind(picture.address, picture.width, picture.height, picture.fileName, picture.storedAt)
    .all();

it("keeps the first publish date of a post that was taken back to draft", async () => {
  await publishedAndTakenBack(db, "seen");
  const loaded = await databaseFrom(await backupOf(db));
  const dates = "SELECT status, published_at, first_published_at FROM posts WHERE slug = 'seen'";
  expect(await loaded.prepare(dates).first()).toEqual({
    status: "draft", published_at: START.toISOString(), first_published_at: START.toISOString(),
  });
});

it("keeps deleted content, which can still be brought back", async () => {
  const { id, revision } = await publishedAndTakenBack(db, "seen");
  await saverOf(db).deleteDraft({ id, revision });
  const folder = await backupOf(db);
  const loaded = await databaseFrom(folder, folder);

  const [deleted, ...others] = await listed(loaded);
  expect(others).toEqual([]);
  expect(deleted).toEqual({ ...(await listed(db))[0], copy: expect.any(Number) });
  const draft = { slug: "seen", title: "Another", description: "D", markdown: "M" };
  await expect(saverOf(loaded).createDrafts([{ locale: "en", draft }])).rejects.toThrow(/Readers once saw “About seen”/);

  await deletingIn(loaded).bringBack(deleted!.copy);
  expect((await filesOf(loaded)).get("posts/en/seen.md")).toContain('firstPubDate: 2026-06-01T10:00:00.000Z\ntags: ["laravel", "edge"]');
  expect(await listed(loaded)).toEqual([]);
});

it("keeps deleted content of every kind", async () => {
  const add = async (kind: string, subject: string, address: string, body: object) => {
    await db.prepare("INSERT INTO previous_copies (kind, subject, body, created_at) VALUES (?1, ?2, ?3, '2026-06-01 10:00:00')").bind(kind, subject, JSON.stringify(body)).all();
    await db.prepare("INSERT INTO deleted_content (kind, subject, address, revision, copy, was_published) SELECT ?1, ?2, ?3, 4, max(id), 0 FROM previous_copies").bind(kind, subject, address).all();
  };
  await add("tag", "1", "old-tag", { slug: "old-tag", tr: "Eski", en: "Old" });
  await add("topic", "2026", "2026", { slug: "2026", match: { all: ["edge"], any: [] } });
  await add("topic", "2026", "2026", { slug: "2026", match: { all: ["laravel"], any: [] } });
  const files = await filesOf(db);
  const folder = await folderWith(files);
  const loaded = await databaseFrom(folder, folder);
  expect((await loaded.prepare("SELECT kind, subject, address, revision FROM deleted_content ORDER BY kind").all()).results).toEqual([
    { kind: "tag", subject: "-1", address: "old-tag", revision: 4 },
    { kind: "topic", subject: "2026", address: "2026", revision: 4 },
    { kind: "topic", subject: "2026", address: "2026", revision: 4 },
  ]);
  const strip = (text: string | undefined) => JSON.parse(text!).map(({ subject, ...rest }: { subject: string }) => rest);
  expect(strip((await filesOf(loaded)).get("deleted.json"))).toEqual(strip(files.get("deleted.json")));
});

it("leaves an address alone when a post is still at it in the local database", async () => {
  await publishedAndTakenBack(db, "seen");
  const before = await backupOf(db);
  const { id, revision } = (await db.prepare("SELECT id, revision FROM posts WHERE slug = 'seen'").first<{ id: number; revision: number }>())!;
  await saverOf(db).deleteDraft({ id, revision });
  const after = await backupOf(db);
  expect(await listed(await databaseFrom(before, after))).toEqual([]);
  expect(await listed(await databaseFrom(after, before))).toEqual([]);
});

it("keeps the records of pictures without their upload links", async () => {
  await addPicture();
  const files = await filesOf(db);
  expect(JSON.parse(files.get("pictures.json")!)).toEqual([picture]);
  expect([...files.values()].join()).not.toContain("secret-token");

  const folder = await folderWith(new Map([...files, [picture.address, "WebP"]]));
  const loaded = await databaseFrom(folder, folder);
  expect((await loaded.prepare("SELECT address, width, height, file_name, created_at, upload_link FROM pictures").all()).results).toEqual([
    { address: picture.address, width: 800, height: 600, file_name: picture.fileName, created_at: picture.storedAt, upload_link: null },
  ]);
});

it("leaves out a picture that is being deleted", async () => {
  await addPicture();
  await db.prepare("UPDATE pictures SET deleting_since = '2026-06-02T10:00:00.000Z'").all();
  expect((await filesOf(db)).has("pictures.json")).toBe(false);
});

it("names a picture whose file is missing", async () => {
  await addPicture();
  await expect(backupOf(db).then((folder) => databaseFrom(folder))).rejects.toThrow(`content${picture.address} is missing`);
});

it("writes no files for what isn't there", async () => {
  const names = [...(await filesOf(db)).keys()];
  expect(names.filter((name) => /pictures|deleted/.test(name))).toEqual([]);
});
