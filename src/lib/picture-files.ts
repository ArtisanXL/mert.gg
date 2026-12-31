/** What picture files say about themselves, read from their bytes. */

export type AcceptedType = "JPEG" | "PNG" | "GIF" | "WebP" | "HEIC" | "TIFF";
export type PictureType = AcceptedType | "SVG" | "AVIF";

const latin = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const SIGNATURES: [AcceptedType, RegExp][] = [
  ["JPEG", /^\xff\xd8\xff/],
  ["PNG", /^\x89PNG\r\n\x1a\n/],
  ["GIF", /^GIF8[79]a/],
  ["WebP", /^RIFF[^]{4}WEBP/],
  ["TIFF", /^(?:II\*\0|MM\0\*)/],
];

const HEIC_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"];

/** The brands of an ISO media file, such as HEIC and AVIF. They share a container, so only these tell them apart. */
function brandsOf(bytes: Uint8Array): string[] {
  if (bytes.length < 16 || latin(bytes, 4, 8) !== "ftyp") return [];
  const end = Math.min(view(bytes).getUint32(0), bytes.length, 256);
  const brands = [latin(bytes, 8, 12)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(latin(bytes, at, at + 4));
  return brands;
}

/** The type by the first bytes, or undefined when it is no picture that we know. */
export function pictureType(bytes: Uint8Array): PictureType | undefined {
  const start = latin(bytes, 0, 1024);
  const found = SIGNATURES.find(([, signature]) => signature.test(start));
  if (found) return found[0];
  const brands = brandsOf(bytes);
  if (brands.some((brand) => brand === "avif" || brand === "avis")) return "AVIF";
  if (brands.some((brand) => HEIC_BRANDS.includes(brand))) return "HEIC";
  return /^(?:\xef\xbb\xbf)?\s*<(?:svg|\?xml|!--|!doctype svg)/i.test(start) && /<svg[\s>]/i.test(start) ? "SVG" : undefined;
}

export interface StillWebp {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
}

interface Chunk {
  name: string;
  data: Uint8Array;
}

function chunksOf(bytes: Uint8Array): Chunk[] | undefined {
  if (bytes.length < 12 || pictureType(bytes) !== "WebP") return undefined;
  const end = 8 + view(bytes).getUint32(4, true);
  if (end > bytes.length) return undefined;
  const chunks: Chunk[] = [];
  for (let at = 12; at < end; ) {
    if (at + 8 > end) return undefined;
    const size = view(bytes).getUint32(at + 4, true);
    if (at + 8 + size > end) return undefined;
    chunks.push({ name: latin(bytes, at, at + 4), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size % 2);
  }
  return chunks;
}

/** Width and height as the picture data itself has them. */
function sizeOf({ name, data }: Chunk): { width: number; height: number } | undefined {
  if (name === "VP8 " && data.length >= 10 && latin(data, 3, 6) === "\x9d\x01\x2a") {
    return { width: view(data).getUint16(6, true) & 0x3fff, height: view(data).getUint16(8, true) & 0x3fff };
  }
  if (name === "VP8L" && data.length >= 5 && data[0] === 0x2f) {
    const bits = view(data).getUint32(1, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

/** Width and height in a `VP8X` chunk, for viewers that go by it. */
const canvasOf = (data: Uint8Array) => ({
  width: (view(data).getUint32(4, true) & 0xffffff) + 1,
  height: (view(data).getUint32(6, true) >>> 8) + 1,
});

/** Bits in the first byte of a `VP8X` chunk. */
const HAS = { animation: 0x02, xmp: 0x04, exif: 0x08 };

/** Everything a still picture needs. What is not here is left out: EXIF, XMP, C2PA and anything unknown. */
const KEPT = ["VP8X", "ICCP", "ALPH", "VP8 ", "VP8L"];

/** Writes a WebP again with only the picture and its colour profile. Undefined when it is not one whole, still WebP. */
export function cleanWebp(bytes: Uint8Array): StillWebp | undefined {
  const chunks = chunksOf(bytes);
  if (!chunks || chunks.some(({ name }) => name === "ANIM" || name === "ANMF")) return undefined;
  const frames = chunks.filter(({ name }) => name === "VP8 " || name === "VP8L");
  const size = frames.length === 1 ? sizeOf(frames[0]!) : undefined;
  if (!size) return undefined;

  const kept = chunks.filter(({ name }) => KEPT.includes(name));
  const length = kept.reduce((sum, { data }) => sum + 8 + data.length + (data.length % 2), 12);
  const clean = new Uint8Array(length);
  const write = (text: string, at: number) => clean.set(Array.from(text, (letter) => letter.charCodeAt(0)), at);
  write("RIFF", 0);
  view(clean).setUint32(4, length - 8, true);
  write("WEBP", 8);
  let at = 12;
  for (const { name, data } of kept) {
    write(name, at);
    view(clean).setUint32(at + 4, data.length, true);
    clean.set(data, at + 8);
    if (name === "VP8X") {
      if (data.length < 10 || data[0]! & HAS.animation) return undefined;
      const canvas = canvasOf(data);
      if (canvas.width !== size.width || canvas.height !== size.height) return undefined;
      clean[at + 8] = data[0]! & ~(HAS.exif | HAS.xmp);
    }
    at += 8 + data.length + (data.length % 2);
  }
  return { bytes: clean, ...size };
}
