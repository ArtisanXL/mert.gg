/** Picture files, and stand-ins for the Images binding and the bucket. For tests. */

const letters = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

export const joined = (...parts: (string | Uint8Array | number[])[]) =>
  new Uint8Array(parts.flatMap((part) => [...(typeof part === "string" ? letters(part) : part)]));

const uint32 = (value: number) => [value & 255, (value >> 8) & 255, (value >> 16) & 255, value >>> 24];

export const chunk = (name: string, data: Uint8Array) =>
  joined(name, uint32(data.length), data, data.length % 2 ? [0] : []);

export const webp = (...chunks: Uint8Array[]) => {
  const body = joined("WEBP", ...chunks);
  return joined("RIFF", uint32(body.length), body);
};

export const frame = (width: number, height: number, bytesPerPixel = 0) =>
  chunk(
    "VP8 ",
    joined(
      [0, 0, 0, 0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8],
      "pixels!",
      new Uint8Array(Math.round(width * height * bytesPerPixel)),
    ),
  );

export const header = (flags: number, width: number, height: number) =>
  chunk("VP8X", joined([flags, 0, 0, 0], uint32(width - 1).slice(0, 3), uint32(height - 1).slice(0, 3)));

export const FILES = {
  JPEG: joined([0xff, 0xd8, 0xff, 0xe0], "photo"),
  PNG: joined([0x89], "PNG\r\n\x1a\n", "drawing"),
  GIF: joined("GIF89a", "moving"),
  WebP: webp(frame(10, 10)),
  HEIC: joined([0, 0, 0, 24], "ftypmif1", [0, 0, 0, 0], "mif1heic", "photo"),
  "TIFF, small end first": joined("II*\0", "scan"),
  "TIFF, big end first": joined("MM\0*", "scan"),
};

type Images = Pick<ImagesBinding, "info" | "input">;

/** Answers like Cloudflare: smaller when asked, still when asked, with whatever metadata it chose to keep. */
export function fakeImages(source: { width: number; height: number }) {
  const state = {
    source,
    bytesPerPixel: 0,
    result: undefined as Uint8Array<ArrayBuffer> | undefined,
    infoError: undefined as number | undefined,
    outputError: undefined as number | undefined,
    conversions: 0,
    qualities: [] as ImageOutputOptions["quality"][],
  };
  const failure = (code: number) => Object.assign(new Error(`IMAGES_ERROR ${code}`), { code });
  const images = {
    info: async () => {
      if (state.infoError) throw failure(state.infoError);
      return { format: "image/jpeg", fileSize: 1, ...state.source };
    },
    input: () => {
      let wanted: ImageTransform = {};
      const transformer = {
        transform: (transform: ImageTransform) => {
          wanted = { ...wanted, ...transform };
          return transformer;
        },
        output: async ({ format, anim, quality }: ImageOutputOptions) => {
          state.conversions += 1;
          state.qualities.push(quality);
          if (state.outputError) throw failure(state.outputError);
          const scale = Math.min(
            wanted.fit === "scale-down" ? 1 : Infinity,
            (wanted.width ?? state.source.width) / state.source.width,
            (wanted.height ?? Infinity) / state.source.height,
          );
          const width = Math.round(state.source.width * scale);
          const height = Math.round(state.source.height * scale);
          const file = webp(
            header(0x20 | 0x08 | 0x04 | (anim === false ? 0 : 0x02), width, height),
            chunk("ICCP", letters("colours")),
            frame(width, height, state.bytesPerPixel),
            chunk("EXIF", letters("owner, 41N 29E")),
            chunk("XMP ", letters("<x:xmpmeta/>")),
            chunk("C2PA", letters("signed by a camera")),
          );
          return { response: () => new Response(state.result ?? file, { headers: { "Content-Type": format } }) };
        },
      };
      return transformer;
    },
  };
  return { state, images: images as unknown as Images };
}

/** Keeps files in memory. */
export function fakeBucket() {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const bucket = {
    get: async (key: string) => {
      const file = files.get(key);
      return file ? { body: new Blob([file]).stream(), arrayBuffer: async () => file.slice().buffer, httpEtag: '"etag"' } : null;
    },
    put: async (key: string, file: Uint8Array<ArrayBuffer>) => void files.set(key, file),
    delete: async (key: string) => void files.delete(key),
  };
  return { files, bucket: bucket as unknown as Pick<R2Bucket, "get" | "put" | "delete"> };
}
