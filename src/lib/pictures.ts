/** Stores the pictures that posts and pages use, and shows them. The one way for a picture to get on the site. */
import { SITE } from "~/consts";
import { cleanWebp, pictureType, type StillWebp } from "./picture-files.ts";
import { IS_USED, isPicturePath, noPicture, PICTURE_FOLDER, type PictureUse, USE_JSON } from "./picture-use.ts";
import { SaveRefused } from "./save-post.ts";

const MAX_WIDTH = 1600;

/** Without a quality the Images binding writes a lossless WebP, which makes a photo several times larger. */
const QUALITY = 85;

export const MAX_BYTES = 20_000_000;

/** Cloudflare's limits for the Images binding. */
const LIMITS = { bytes: MAX_BYTES, side: 12_000, area: 100_000_000 };

const ACCEPTED = "JPEG, PNG, GIF, WebP, HEIC and TIFF are accepted.";
const TOO_LARGE = "The picture is too large for Cloudflare: at most 12,000 pixels on a side and 100 megapixels, all frames of an animation together.";
const UNREADABLE = "Cloudflare could not read the picture. The file may be damaged.";

/** Claude takes at most about 150,000 characters in one answer, and base64 turns three bytes into four. */
const VIEW_BYTES = 105_000;
/** Numbers of pixels to try, for a picture with more bytes than that. By area, so that a tall screenshot stays readable. */
const VIEW_AREAS = [1_080_000, 480_000, 200_000];

/** What Cloudflare's error codes mean for the owner. Any other code is a fault. */
const REASONS: Record<number, string> = {
  9402: TOO_LARGE,
  9412: UNREADABLE,
  9413: TOO_LARGE,
  9422: "Cloudflare's free transformations of this month are used up. They start again next month.",
  9520: UNREADABLE,
  9522: TOO_LARGE,
  9523: UNREADABLE,
  9529: "The picture took Cloudflare too long. Try a smaller one.",
};

/** How long a picture may be kept on the site's own hostname: a day in browsers, a week at Cloudflare. */
const KEPT = { "Cache-Control": "public, max-age=86400", "Cloudflare-CDN-Cache-Control": "public, max-age=604800" };
const NOT_KEPT = { "Cache-Control": "no-store", "Cloudflare-CDN-Cache-Control": "no-store" };

export interface StoredPicture {
  /** Path on the site, as texts use it. */
  address: string;
  width: number;
  height: number;
}

export interface ListedPicture extends StoredPicture {
  /** What the file was called where it came from. */
  fileName: string | null;
  storedAt: string;
  usedIn: PictureUse;
  /** Deleting it began and is not finished. It can't be used any more. */
  beingDeleted?: true;
}

type Step = "done" | "failed" | "not started";

/** How far deleting a picture came. A step starts only after the one before it succeeded. */
export interface PictureDeletion {
  file: Step;
  pageCache: Step;
  record: Step;
}

interface ListedRow extends StoredPicture {
  fileName: string | null;
  storedAt: string;
  usedIn: string;
  deletingSince: string | null;
}

const LISTED = `SELECT address, width, height, file_name AS fileName, created_at AS storedAt, deleting_since AS deletingSince,
  ${USE_JSON} AS usedIn FROM pictures`;

const toListed = ({ usedIn, deletingSince, ...picture }: ListedRow): ListedPicture => ({
  ...picture,
  usedIn: JSON.parse(usedIn) as PictureUse,
  ...(deletingSince === null ? {} : { beingDeleted: true }),
});

export interface PictureTools {
  db: D1Database;
  bucket: Pick<R2Bucket, "get" | "put" | "delete">;
  images: Pick<ImagesBinding, "info" | "input">;
  now?: () => Date;
}

export type Pictures = ReturnType<typeof createPictures>;

const refuse = (reason: string) => new SaveRefused("invalid", reason);
const keyOf = (address: string) => address.slice(1);

const isUsed = ({ texts, shareImages, pages }: PictureUse) => texts.length + shareImages.length + pages.length > 0;

function stillUsed({ address, usedIn: { texts, shareImages, pages } }: ListedPicture): SaveRefused {
  const places = [
    ...texts.map((post) => `${post} (text)`),
    ...shareImages.map((post) => `${post} (share image)`),
    ...pages.map((page) => `${page} (page)`),
  ];
  return refuse(`${address} is used in ${places.join(", ")}. Take it out there first.`);
}

async function succeeds(step: () => Promise<unknown>): Promise<"done" | "failed"> {
  try {
    await step();
    return "done";
  } catch (error) {
    console.error(error);
    return "failed";
  }
}

async function read(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let length = 0;
  const reader = body?.getReader();
  while (reader) {
    const { done, value } = await reader.read().catch(() => {
      throw refuse("The picture stopped arriving before its end. Try again.");
    });
    if (done) break;
    length += value.length;
    if (length > LIMITS.bytes) {
      await reader.cancel().catch(() => {});
      throw refuse("The picture is larger than 20 MB.");
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function checkType(bytes: Uint8Array): void {
  const type = pictureType(bytes);
  if (!type) throw refuse(`This is not a picture of a known type. ${ACCEPTED}`);
  if (type === "SVG" || type === "AVIF") throw refuse(`This is ${type}, which can't be stored. ${ACCEPTED}`);
}

async function explained<T>(step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    const reason = REASONS[(error as Partial<ImagesError>).code ?? 0];
    throw reason ? refuse(reason) : error;
  }
}

/** One side can become the other when the picture is turned upright. */
const fits = (after: StillWebp, before: { width: number; height: number }) =>
  after.width <= MAX_WIDTH &&
  Math.max(after.width, after.height) <= Math.max(before.width, before.height) &&
  Math.min(after.width, after.height) <= Math.min(before.width, before.height);

/** Makes a still WebP that is at most this wide. */
const toWebp = (images: PictureTools["images"], bytes: Uint8Array<ArrayBuffer>, { width, quality }: { width: number; quality: number }) =>
  explained(async () => {
    const result = await images
      .input(new Blob([bytes]).stream())
      .transform({ width, fit: "scale-down" })
      .output({ format: "image/webp", anim: false, quality });
    return new Uint8Array(await result.response().arrayBuffer());
  });

async function convert(images: PictureTools["images"], bytes: Uint8Array<ArrayBuffer>): Promise<StillWebp> {
  const before = await explained(() => images.info(new Blob([bytes]).stream()));
  if (!("width" in before)) throw refuse(UNREADABLE);
  if (Math.max(before.width, before.height) > LIMITS.side || before.width * before.height > LIMITS.area) throw refuse(TOO_LARGE);
  const after = cleanWebp(await toWebp(images, bytes, { width: MAX_WIDTH, quality: QUALITY }));
  if (!after || !fits(after, before)) {
    throw refuse(`What came back from the conversion is not a still WebP of at most ${MAX_WIDTH} pixels wide, so nothing was stored.`);
  }
  return after;
}

/** A copy small enough for Claude to look at. It is not stored. */
async function smallerCopy(images: PictureTools["images"], { bytes, width, height }: StillWebp): Promise<Uint8Array<ArrayBuffer>> {
  for (const area of VIEW_AREAS) {
    const copy = await toWebp(images, bytes, { width: Math.min(width, Math.round(Math.sqrt((area * width) / height))), quality: 75 });
    if (copy.length <= VIEW_BYTES) return copy;
  }
  throw refuse("The picture is too large to view, even as a smaller copy.");
}

export function createPictures({ db, bucket, images, now = () => new Date() }: PictureTools) {
  /** One stored picture, or a refusal when it is not there. */
  async function find(address: string): Promise<ListedPicture> {
    const row = await db.prepare(`${LISTED} WHERE address = ?1`).bind(address).first<ListedRow>();
    if (!row) throw refuse(noPicture(address));
    return toListed(row);
  }

  /** D1 can save a change and still report an error. */
  async function isGone(address: string): Promise<boolean> {
    try {
      return (await db.prepare("SELECT 1 AS found FROM pictures WHERE address = ?1").bind(address).first()) === null;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  /** A picture that can be deleted: nothing uses it, or deleting it has begun. */
  async function findUnused(address: string): Promise<ListedPicture> {
    const picture = await find(address);
    if (!picture.beingDeleted && isUsed(picture.usedIn)) throw stillUsed(picture);
    return picture;
  }

  return {
    findUnused,

    /**
     * Converts a picture and stores it under a random name. No original is kept.
     * The row comes first and goes last, so that every file has one.
     */
    async add(body: ReadableStream<Uint8Array> | null, { fileName, uploadToken = null }: { fileName: string | null; uploadToken?: string | null }): Promise<StoredPicture> {
      const original = await read(body);
      checkType(original);
      const { bytes, width, height } = await convert(images, original);
      const address = `${PICTURE_FOLDER}${crypto.randomUUID()}.webp`;
      await db
        .prepare("INSERT INTO pictures (address, width, height, file_name, created_at, upload_link) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
        .bind(address, width, height, fileName, now().toISOString(), uploadToken)
        .run();
      try {
        await bucket.put(keyOf(address), bytes, { httpMetadata: { contentType: "image/webp" } });
      } catch (error) {
        await bucket.delete(keyOf(address));
        await db.prepare("DELETE FROM pictures WHERE address = ?1").bind(address).run();
        throw error;
      }
      return { address, width, height };
    },

    /** The stored pictures, newest first: all of them, those that can be deleted, or those that came through one upload link. */
    async list({ unused = false, uploadToken = null }: { unused?: boolean; uploadToken?: string | null } = {}): Promise<ListedPicture[]> {
      const { results } = await db
        .prepare(
          `${LISTED} WHERE (?1 IS NULL OR upload_link = ?1) ${unused ? `AND (deleting_since IS NOT NULL OR NOT ${IS_USED})` : ""}
            ORDER BY created_at DESC, rowid DESC`,
        )
        .bind(uploadToken)
        .all<ListedRow>();
      return results.map(toListed);
    },

    /**
     * Deletes a picture for good, or goes on where an earlier call stopped. Refused while something uses it.
     *
     * The row goes last, so that a picture that is not gone yet stays in the list. `alongside` is saved with that.
     */
    async delete(
      address: string,
      { clearPages, alongside }: { clearPages: () => Promise<"done" | "failed" | "not needed">; alongside: D1PreparedStatement[] },
    ): Promise<PictureDeletion> {
      await db
        .batch([
          db
            .prepare(
              `INSERT INTO previous_copies (kind, subject, body)
               SELECT 'post', '', NULL WHERE NOT EXISTS
                 (SELECT 1 FROM pictures WHERE address = ?1 AND (deleting_since IS NOT NULL OR NOT ${IS_USED}))`,
            )
            .bind(address),
          db
            .prepare("UPDATE pictures SET deleting_since = coalesce(deleting_since, ?2) WHERE address = ?1")
            .bind(address, now().toISOString()),
        ])
        .catch(async (error) => {
          await findUnused(address);
          throw error;
        });
      const file = await succeeds(() => bucket.delete(keyOf(address)));
      if (file === "failed") return { file, pageCache: "not started", record: "not started" };
      if ((await clearPages()) === "failed") return { file, pageCache: "failed", record: "not started" };
      const record = await succeeds(() => db.batch([db.prepare("DELETE FROM pictures WHERE address = ?1").bind(address), ...alongside]));
      return { file, pageCache: "done", record: record === "done" || (await isGone(address)) ? "done" : "failed" };
    },

    /** The WebP file of a stored picture for Claude to look at, or a smaller copy when the file is too large for an answer. */
    async view(address: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; isSmaller: boolean }> {
      const size = await db
        .prepare("SELECT width, height FROM pictures WHERE address = ?1")
        .bind(address)
        .first<{ width: number; height: number }>();
      const picture = size && (await bucket.get(keyOf(address)));
      if (!picture) throw refuse(noPicture(address));
      const bytes = new Uint8Array(await picture.arrayBuffer());
      if (bytes.length <= VIEW_BYTES) return { bytes, isSmaller: false };
      return { bytes: await smallerCopy(images, { bytes, ...size }), isSmaller: true };
    },

    /** Answers a request for a path that `isPicturePath` accepts. */
    async serve(request: Request): Promise<Response> {
      const { hostname, pathname } = new URL(request.url);
      const picture = isPicturePath(pathname) ? await bucket.get(keyOf(pathname)) : null;
      if (!picture) return new Response("Not found", { status: 404, headers: NOT_KEPT });
      return new Response(picture.body, {
        headers: {
          "Content-Type": "image/webp",
          ETag: picture.httpEtag,
          ...(hostname === new URL(SITE.url).hostname ? KEPT : NOT_KEPT),
        },
      });
    },
  };
}
