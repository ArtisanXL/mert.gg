import { expect, it } from "vitest";
import { preferredLocale } from "./preferred-locale";

it.each([
  ["tr-TR,tr;q=0.9,en;q=0.8", "tr"],
  ["en-US,en;q=0.9,tr;q=0.8", "en"],
  ["en;q=0.5, tr;q=0.9", "tr"],
  ["de-DE,de;q=0.9,tr;q=0.3", "tr"],
  ["tr;q=0,en;q=0.1", "en"],
  ["de", "en"],
  ["", "en"],
  [null, "en"],
])("%s → %s", (header, locale) => {
  expect(preferredLocale(header)).toBe(locale);
});
