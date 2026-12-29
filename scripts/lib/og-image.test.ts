import { expect, test } from "vitest";
import { renderOgPng } from "./og-image.ts";

/** A letter that no font has is drawn as the same empty box as any other. */
const draw = async (letter: string) =>
  Buffer.from(await renderOgPng({ title: letter, tags: [letter], locale: "tr" })).toString("base64");

test("share images can draw every Turkish letter", async () => {
  const missing = await draw("\uE000");
  for (const letter of "çğıöşüÇĞİÖŞÜ") expect(await draw(letter), letter).not.toBe(missing);
});
