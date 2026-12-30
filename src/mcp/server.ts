/** The tools Claude sees. */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getPage, getPost, listPages, listPosts, listTags, listTopics } from "./content.ts";

const INSTRUCTIONS = `The content of mert.gg, a personal blog in Turkish (tr) and English (en).
A post is in one language. The post that says the same in the other language is its counterpart; both have the same translationKey.
A draft is not visible to readers. Topics gather posts by their tags.
Nothing can be changed yet.`;

const locale = z.enum(["tr", "en"]).describe("Language");
const READS = { readOnlyHint: true, openWorldHint: false } as const;

const answer = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const missing = (text: string) => ({ ...answer(text), isError: true });

export function createServer(db: D1Database): McpServer {
  const server = new McpServer({ name: "mert.gg", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "list_posts",
    {
      title: "List posts",
      description: "Lists posts without their text: drafts first, then the newest. Without filters it lists every post in both languages.",
      inputSchema: z.object({
        locale: locale.optional(),
        status: z.enum(["draft", "published"]).optional(),
        tag: z.string().optional().describe("Slug of a tag, from list_tags"),
      }),
      annotations: READS,
    },
    async (filter) => answer(await listPosts(db, filter)),
  );

  server.registerTool(
    "get_post",
    {
      title: "Read a post",
      description: "Reads one post, draft or published, with its Markdown text and its counterpart.",
      inputSchema: z.object({ locale, slug: z.string() }),
      annotations: READS,
    },
    async ({ locale, slug }) => {
      const post = await getPost(db, locale, slug);
      return post ? answer(post) : missing(`There is no post ${locale}/${slug}. See list_posts.`);
    },
  );

  server.registerTool(
    "list_pages",
    {
      title: "List pages",
      description: "Lists the hand-written pages that are not posts, such as about and CV.",
      annotations: READS,
    },
    async () => answer(await listPages(db)),
  );

  server.registerTool(
    "get_page",
    {
      title: "Read a page",
      description: "Reads the text of one page as JSON. The site fills in words in braces, such as {name}.",
      inputSchema: z.object({ locale, slug: z.string().describe("From list_pages") }),
      annotations: READS,
    },
    async ({ locale, slug }) => {
      const page = await getPage(db, locale, slug);
      return page === undefined ? missing(`There is no page ${locale}/${slug}. See list_pages.`) : answer(page);
    },
  );

  server.registerTool(
    "list_topics",
    {
      title: "List topics",
      description:
        "Lists the topics with their texts in both languages. A post is in a topic when it has every tag in matchAll and, if matchAny is not empty, at least one tag from it.",
      annotations: READS,
    },
    async () => answer(await listTopics(db)),
  );

  server.registerTool(
    "list_tags",
    {
      title: "List tags",
      description: "Lists the tags with their names in both languages and how many posts use them, drafts included.",
      annotations: READS,
    },
    async () => answer(await listTags(db)),
  );

  return server;
}
