import type { APIContext } from "astro";
import { getPostUrl } from "~/lib/posts";
import { SITE } from "~/consts";

export async function GET({ locals: { store } }: APIContext) {
  const [topics, enPosts, trPosts] = await Promise.all([
    store.topics("en"),
    store.posts("en"),
    store.posts("tr"),
  ]);

  const lines: string[] = [];

  lines.push(`# ${SITE.title}`);
  lines.push("");
  lines.push(
    `> Field notes from a Laravel developer working at the Cloudflare edge — what broke, why, how it got fixed. Bilingual: Turkish and English.`,
  );
  lines.push("");

  lines.push("## About");
  lines.push(`- [About ${SITE.author.name}](${SITE.url}/en/about/): Personal background, how the blog started, and how to get in touch.`);
  lines.push(`- [CV](${SITE.url}/en/cv/): Education, projects, and awards — the short version.`);
  lines.push(`- [Colophon](${SITE.url}/en/colophon/): How this site is built — Astro 7 on Cloudflare Workers, content in D1.`);
  lines.push("");

  lines.push("## Topics");
  for (const topic of topics) {
    lines.push(`- [${topic.title}](${SITE.url}/en/topics/${topic.slug}/): ${topic.description}`);
  }
  lines.push("");

  lines.push("## Posts (English)");
  for (const post of enPosts) {
    const url = new URL(getPostUrl(post), SITE.url).toString();
    lines.push(`- [${post.title}](${url}): ${post.description}`);
  }
  lines.push("");

  lines.push("## Posts (Turkish)");
  for (const post of trPosts) {
    const url = new URL(getPostUrl(post), SITE.url).toString();
    lines.push(`- [${post.title}](${url}): ${post.description}`);
  }
  lines.push("");

  const body = lines.join("\n");

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
