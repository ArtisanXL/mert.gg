import { SITE } from "~/consts";

const icon = (src: string, size: number) => ({ src, sizes: `${size}x${size}`, type: "image/png" });

export function GET() {
  const manifest = {
    name: SITE.title,
    short_name: "mert.gg",
    description: "Notes on Laravel and edge. What worked, what didn't.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: SITE.themeColor,
    icons: [
      icon("/icon-192.png", 192),
      icon("/icon-512.png", 512),
      { ...icon("/icon-512-maskable.png", 512), purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/manifest+json" } });
}
