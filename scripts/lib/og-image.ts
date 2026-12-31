/** Draws share images in Node, with the binaries and fonts from `node_modules`. */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createDrawing, FONTS, type OgRenderInput } from "../../src/lib/share-image-drawing.ts";

export type { OgRenderInput };

const require = createRequire(import.meta.url);
const read = async (path: string) => new Uint8Array(await readFile(require.resolve(path)));

/** Loaded once and reused for every post. */
let drawing: ReturnType<typeof createDrawing> | undefined;

async function load() {
  const [layout, resvg, ...fonts] = await Promise.all([
    read("satori/layout.wasm"),
    read("@resvg/resvg-wasm/index_bg.wasm"),
    ...FONTS.map(({ path }) => read(path)),
  ]);
  return createDrawing({ layout, resvg, fonts: Object.fromEntries(FONTS.map(({ path }, i) => [path, fonts[i]!])) });
}

export async function renderOgPng(input: OgRenderInput): Promise<Uint8Array<ArrayBuffer>> {
  return (await (drawing ??= load()))(input);
}
