/** Stores the pictures that posts and pages use, and shows them. The one way for a picture to get on the site. */
import { SITE } from "~/consts";
import { cleanWebp, pictureType, type StillWebp } from "./picture-files.ts";
import { SaveRefused } from "./save-post.ts";

const FOLDER = "/pictures/";
const MAX_WIDTH = 1600;

/** Cloudflare's limits for the Images binding. */
const LIMITS = { bytes: 20_000_000, side: 12_000, area: 100_000_000 };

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
}

export interface PictureTools {
  db: D1Database;
  bucket: Pick<R2Bucket, "get" | "put" | "delete">;
  images: Pick<ImagesBinding, "info" | "input">;
}

export type Pictures = ReturnType<typeof createPictures>;

const refuse = (reason: string) => new SaveRefused("invalid", reason);
const keyOf = (address: string) => address.slice(1);

export const isPicturePath = (pathname: string): boolean => pathname.startsWith(FOLDER);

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
const toWebp = (images: PictureTools["images"], bytes: Uint8Array<ArrayBuffer>, { width, quality }: { width: number; quality?: number }) =>
  explained(async () => {
    const result = await images
      .input(new Blob([bytes]).stream())
      .transform({ width, fit: "scale-down" })
      .output({ format: "image/webp", anim: false, ...(quality ? { quality } : {}) });
    return new Uint8Array(await result.response().arrayBuffer());
  });

async function convert(images: PictureTools["images"], bytes: Uint8Array<ArrayBuffer>): Promise<StillWebp> {
  const before = await explained(() => images.info(new Blob([bytes]).stream()));
  if (!("width" in before)) throw refuse(UNREADABLE);
  if (Math.max(before.width, before.height) > LIMITS.side || before.width * before.height > LIMITS.area) throw refuse(TOO_LARGE);
  const after = cleanWebp(await toWebp(images, bytes, { width: MAX_WIDTH }));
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

export function createPictures({ db, bucket, images }: PictureTools) {
  return {
    /**
     * Converts a picture and stores it under a random name. No original is kept.
     * The row comes first and goes last, so that every file has one.
     */
    async add(body: ReadableStream<Uint8Array> | null, { fileName }: { fileName: string | null }): Promise<StoredPicture> {
      const original = await read(body);
      checkType(original);
      const { bytes, width, height } = await convert(images, original);
      const address = `${FOLDER}${crypto.randomUUID()}.webp`;
      await db
        .prepare("INSERT INTO pictures (address, width, height, file_name, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(address, width, height, fileName, new Date().toISOString())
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

    /** Every stored picture, newest first. */
    async list(): Promise<ListedPicture[]> {
      const { results } = await db
        .prepare(
          `SELECT address, width, height, file_name AS fileName, created_at AS storedAt
             FROM pictures ORDER BY created_at DESC, rowid DESC`,
        )
        .all<ListedPicture>();
      return results;
    },

    /** The WebP file of a stored picture for Claude to look at, or a smaller copy when the file is too large for an answer. */
    async view(address: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; isSmaller: boolean }> {
      const size = await db
        .prepare("SELECT width, height FROM pictures WHERE address = ?1")
        .bind(address)
        .first<{ width: number; height: number }>();
      const picture = size && (await bucket.get(keyOf(address)));
      if (!picture) throw refuse(`There is no stored picture at "${address}". See list_pictures.`);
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
