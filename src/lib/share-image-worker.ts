/** Draws share images in the Worker, with the binaries and fonts bundled into it. */
import layout from "satori/layout.wasm";
import resvg from "@resvg/resvg-wasm/index_bg.wasm";
import geist500 from "@fontsource/geist/files/geist-latin-500-normal.woff2?inline";
import geistExt500 from "@fontsource/geist/files/geist-latin-ext-500-normal.woff2?inline";
import geist600 from "@fontsource/geist/files/geist-latin-600-normal.woff2?inline";
import geistExt600 from "@fontsource/geist/files/geist-latin-ext-600-normal.woff2?inline";
import geist700 from "@fontsource/geist/files/geist-latin-700-normal.woff2?inline";
import geistExt700 from "@fontsource/geist/files/geist-latin-ext-700-normal.woff2?inline";
import mono600 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2?inline";
import monoExt600 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-ext-600-normal.woff2?inline";
import { createDrawing, FONTS } from "./share-image-drawing.ts";

/** In the order of `FONTS`. */
const files = [geist500, geistExt500, geist600, geistExt600, geist700, geistExt700, mono600, monoExt600];

const bytes = (dataUrl: string) =>
  Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (letter) => letter.charCodeAt(0));

let drawing: ReturnType<typeof createDrawing> | undefined;

/** Loaded on the first call and reused while the Worker stays in memory. */
export function shareImageDrawing(): ReturnType<typeof createDrawing> {
  return (drawing ??= createDrawing({
    layout,
    resvg,
    fonts: Object.fromEntries(FONTS.map(({ path }, i) => [path, bytes(files[i]!)])),
  }));
}
