/**
 * Site-wide metadata that is language-neutral.
 * Strings shown to readers live in `src/i18n/{tr,en}.ts`.
 *
 * Who writes the site is not in the repository: it comes from the variables in
 * `.env.example`. The build puts their values in place of `process.env.*`
 * (see `astro.config.mjs`), and the scripts read them from `.env`.
 */
const name = process.env.AUTHOR_NAME || "mert.gg";
const twitter = process.env.AUTHOR_TWITTER;
const linkedin = process.env.AUTHOR_LINKEDIN;

/** Accounts linked in the footer and in the structured data. */
const social = [
  { label: "GitHub", href: "https://github.com/artisanxl" },
  ...(twitter ? [{ label: "Twitter", href: `https://twitter.com/${twitter}` }] : []),
  ...(linkedin ? [{ label: "LinkedIn", href: linkedin }] : []),
];

export const SITE = {
  url: "https://mert.gg",
  title: name === "mert.gg" ? name : `mert.gg — ${name}`,
  author: {
    name,
    email: "hi@mert.gg",
    handle: twitter ? `@${twitter}` : undefined,
    avatar: "/avatar.svg",
    initials: name
      .split(/\s+/)
      .map((word) => word.charAt(0).toUpperCase())
      .join(""),
  },
  sourceRepo: "https://github.com/ArtisanXL/astro-blog",
  themeColor: "#ff5c1f",
  ogImage: "/og-default.png",
  social,
};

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
