/**
 * Per-post Open Graph image renderer.
 *
 * Satori turns a React-element-shaped tree (here built as plain objects so we
 * don't need a JSX runtime) into an SVG. resvg rasterises the
 * SVG into a 1200×630 PNG suitable for og:image and twitter:image.
 */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { SITE } from "../../src/consts.ts";

const require = createRequire(import.meta.url);

/** Fontsource splits each font: `latin` has the basic letters, `latin-ext` the
 * rest of the Turkish ones (ğ, ş, İ). Satori looks a letter up in the listed
 * families in order, so each half gets a family name of its own. */
const SANS = "Geist, Geist Ext";
const MONO = "JetBrains Mono, JetBrains Mono Ext";

/** The site itself uses the variable Geist; Satori draws only the default weight
 * of a variable font, so the images use the static files. */
const FONTS = [
  ...[500, 600, 700].map((weight) => ({ name: "Geist", file: "geist", weight })),
  { name: "JetBrains Mono", file: "jetbrains-mono", weight: 600 },
].flatMap(({ name, file, weight }) => [
  { name, weight, path: `@fontsource/${file}/files/${file}-latin-${weight}-normal.woff2` },
  { name: `${name} Ext`, weight, path: `@fontsource/${file}/files/${file}-latin-ext-${weight}-normal.woff2` },
]);

/** Read once and reused for every post. */
let _fonts: Promise<{ name: string; data: Uint8Array; weight: number; style: "normal" }[]> | undefined;

function loadFonts() {
  return (_fonts ??= Promise.all(
    FONTS.map(async ({ name, weight, path }) => ({
      name,
      weight,
      style: "normal" as const,
      data: await readFile(require.resolve(path)),
    })),
  ));
}

const BRAND_ACCENT = SITE.themeColor; // #ff5c1f
const BG = "#0a0a0a";
const FG = "#f5f5f5";
const MUTED = "#9a9a9a";
const BORDER = "#1f1f1f";

export interface OgRenderInput {
  title: string;
  /** Labels as readers see them. */
  tags: string[];
  locale: string;
}

/** Picks a title font size that keeps the headline within 3 lines. */
function titleSize(title: string): number {
  const len = title.length;
  if (len <= 40) return 76;
  if (len <= 60) return 64;
  if (len <= 90) return 54;
  return 46;
}

/**
 * Compose the satori-shaped element tree. Satori only honours a flexbox
 * subset of CSS — every container needs `display: 'flex'`.
 */
function buildNode({ title, tags, locale }: OgRenderInput) {
  const fontSize = titleSize(title);

  const tagChip = (label: string) => ({
    type: "div",
    props: {
      style: {
        display: "flex",
        padding: "8px 16px",
        borderRadius: 999,
        border: `1px solid ${BORDER}`,
        background: "#141414",
        fontFamily: MONO,
        fontSize: 22,
        color: MUTED,
        marginRight: 12,
      },
      children: label,
    },
  });

  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        flexDirection: "column",
        // Satori, like CSS, adds padding and borders to the size otherwise.
        boxSizing: "border-box",
        width: "100%",
        height: "100%",
        background: BG,
        color: FG,
        fontFamily: SANS,
        padding: "64px 72px",
        position: "relative",
      },
      children: [
        // Top stripe accent
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              height: 6,
              background: BRAND_ACCENT,
              display: "flex",
            },
          },
        },
        // Header row: brand mark + host, locale chip on the right
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 56,
            },
            children: [
              {
                type: "div",
                props: {
                  style: { display: "flex", alignItems: "center" },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 56,
                          height: 56,
                          borderRadius: 12,
                          background: BRAND_ACCENT,
                          color: "#ffffff",
                          fontFamily: MONO,
                          fontSize: 30,
                          fontWeight: 600,
                          marginRight: 18,
                        },
                        children: "m",
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          fontFamily: MONO,
                          fontSize: 26,
                          color: FG,
                        },
                        children: [
                          { type: "span", props: { children: "mert" } },
                          {
                            type: "span",
                            props: { style: { color: MUTED }, children: ".gg" },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    padding: "8px 16px",
                    borderRadius: 8,
                    border: `1px solid ${BORDER}`,
                    fontFamily: MONO,
                    fontSize: 22,
                    color: MUTED,
                    letterSpacing: 2,
                  },
                  children: locale.toUpperCase(),
                },
              },
            ],
          },
        },
        // Title
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              fontSize,
              fontWeight: 600,
              lineHeight: 1.1,
              letterSpacing: -1.5,
              color: FG,
              maxWidth: "100%",
              flexGrow: 1,
            },
            children: title,
          },
        },
        // Footer row: tags + author
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 56,
              paddingTop: 32,
              borderTop: `1px solid ${BORDER}`,
            },
            children: [
              {
                type: "div",
                props: {
                  style: { display: "flex" },
                  children: tags.slice(0, 2).map((t) => tagChip(t)),
                },
              },
              {
                type: "div",
                props: {
                  style: { display: "flex", alignItems: "center" },
                  children: [
                    {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          boxSizing: "border-box",
                          width: 44,
                          height: 44,
                          borderRadius: 999,
                          border: `2px solid ${BRAND_ACCENT}`,
                          background: "#2a1409",
                          color: BRAND_ACCENT,
                          fontFamily: MONO,
                          fontWeight: 600,
                          fontSize: 18,
                          marginRight: 14,
                        },
                        children: SITE.author.initials,
                      },
                    },
                    {
                      type: "div",
                      props: {
                        style: { display: "flex", fontSize: 24, color: FG },
                        children: SITE.author.name,
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  };
}

/**
 * Render an OG image to PNG. Cached fonts mean per-post calls are cheap once warmed up.
 */
export async function renderOgPng(input: OgRenderInput): Promise<Buffer> {
  const fonts = await loadFonts();
  // Cast to `any` — satori's React types don't apply to our object form.
  const svg = await satori(buildNode(input) as any, {
    width: 1200,
    height: 630,
    fonts: fonts as any,
  });
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } });
  return resvg.render().asPng();
}
