/**
 * Site-wide metadata that is language-neutral.
 * Strings shown to readers live in `src/i18n/{tr,en}.ts`.
 */
export const SITE = {
  url: "https://mert.gg",
  title: "mert.gg — mert.gg",
  author: {
    name: "mert.gg",
    email: "hi@mert.gg",
    handle: "@example",
    twitter: "https://twitter.com/example",
    github: "https://github.com/artisanxl",
    linkedin: "https://tr.linkedin.com/in/example",
    avatar: "/avatar.svg",
    initials: "MD",
  },
  sourceRepo: "https://github.com/ArtisanXL/astro-blog",
  themeColor: "#ff5c1f",
  ogImage: "/og-default.png",
  social: [
    { label: "GitHub", href: "https://github.com/artisanxl" },
    { label: "Twitter", href: "https://twitter.com/example" },
    { label: "LinkedIn", href: "https://tr.linkedin.com/in/example" },
  ],
} as const;

export type SiteConfig = typeof SITE;

/** Bare host name — "mert.gg". For title suffixes. */
export const BRAND = new URL(SITE.url).host;

/** Nav entries are slug-keyed; labels resolve through `useTranslations(locale).nav`. */
export const NAV_KEYS = [
  "home",
  "blog",
  "topics",
  "tags",
  "about",
  "cv",
  "colophon",
] as const;
export type NavKey = (typeof NAV_KEYS)[number];

/** Path each nav key resolves to within a locale (prepend `/${locale}`). */
export const NAV_PATHS: Record<NavKey, string> = {
  home: "/",
  blog: "/blog",
  topics: "/topics",
  tags: "/tags",
  about: "/about",
  cv: "/cv",
  colophon: "/colophon",
};
