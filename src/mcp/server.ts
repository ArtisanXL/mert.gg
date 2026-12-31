/** The tools Claude sees. */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { SaveRefused, type SavedPost } from "~/lib/save-post";
import { addTag } from "~/lib/save-tag";
import { getPage, getPost, listPages, listPosts, listTags, listTopics } from "./content.ts";
import { createDraftTools } from "./drafts.ts";
import type { McpServices } from "./index.ts";
import { previewPath } from "./preview.ts";

const INSTRUCTIONS = `The content of mert.gg, a personal blog in Turkish (tr) and English (en).
A post is in one language. The post that says the same in the other language is its counterpart; both have the same translationKey.
A draft is not visible to readers. Topics gather posts by their tags.
You can create and edit drafts and add tags without asking first. A new post is drafted in both languages.
Give the owner the preview address of a draft you wrote.
Posts that are published, pages, topics and existing tags can't be changed yet.`;

const locale = z.enum(["tr", "en"]).describe("Language");
const READS = { readOnlyHint: true, openWorldHint: false } as const;

const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const slug = z.string().describe("Last part of the address: a-z, 0-9 and hyphens");
const fields = {
  title: z.string(),
  description: z.string().describe("One or two sentences for lists, search results and share cards"),
  markdown: z.string().describe("The text, without the title"),
};
const options = {
  featured: z.boolean().optional().describe("Shows the post as featured on the home page"),
  noindex: z.boolean().optional().describe("Hides the post from search engines"),
  canonical: z.string().nullable().optional().describe("Original address, when the post was first published elsewhere"),
  image: z.string().nullable().optional().describe("Address of an own share image, in place of the drawn one"),
};
const tags = z.array(z.string()).optional().describe("Slugs from list_tags, the most important first: the share image shows two");
const text = z.strictObject({ slug, ...fields, ...options }).optional();

const answer = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const refused = (text: string) => ({ ...answer(text), isError: true });

/** Tells Claude why a change was refused. Anything else is a fault. */
async function attempt(change: () => Promise<unknown>) {
  try {
    return answer(await change());
  } catch (error) {
    if (error instanceof SaveRefused) return refused(error.message);
    throw error;
  }
}

export function createServer({ db, loadSaver, origin }: Omit<McpServices, "site"> & { origin: string }): McpServer {
  const drafts = createDraftTools(db, loadSaver);
  const summary = ({ locale, slug, status, revision }: SavedPost) => ({
    locale, slug, status, revision, preview: `${origin}${previewPath(locale, slug)}`,
  });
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
      description: "Reads one post, draft or published, with its Markdown text, its counterpart and the revision that edit_draft needs.",
      inputSchema: z.object({ locale, slug: z.string() }),
      annotations: READS,
    },
    async ({ locale, slug }) => {
      const post = await getPost(db, locale, slug);
      return post ? answer(post) : refused(`There is no post ${locale}/${slug}. See list_posts.`);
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
      return page === undefined ? refused(`There is no page ${locale}/${slug}. See list_pages.`) : answer(page);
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

  server.registerTool(
    "create_draft",
    {
      title: "Create a draft",
      description:
        "Creates a post that readers don't see, in one or both languages. Two languages given together are linked as counterparts, and either both are saved or none.",
      inputSchema: z.strictObject({
        tr: text.describe("The Turkish post"),
        en: text.describe("The English post"),
        tags,
        counterpart: z.string().optional().describe("Only with one language: slug of the existing post in the other language to link to"),
      }),
      annotations: WRITES,
    },
    (input) =>
      attempt(async () => {
        const saved = await drafts.create(input);
        return { posts: saved.map(summary), ...(saved.length === 1 ? { reminder: await drafts.reminder(saved[0]!) } : {}) };
      }),
  );

  server.registerTool(
    "edit_draft",
    {
      title: "Edit a draft",
      description: "Changes the named fields of a draft and leaves the others. The previous copy is kept. Refused when the draft changed since it was read.",
      inputSchema: z.strictObject({
        locale,
        slug: z.string(),
        revision: z.number().int().describe("From get_post, or from the last save"),
        changes: z.strictObject({
          slug: slug.optional().describe("New address. Not possible once the post has been published"),
          title: fields.title.optional(),
          description: fields.description.optional(),
          markdown: z.string().optional().describe("The whole new text. For small changes use replacements"),
          replacements: z
            .array(z.strictObject({ find: z.string(), replaceWith: z.string() }))
            .optional()
            .describe("Changes inside the text, applied in order. Each text to find has to be there exactly once"),
          tags,
          ...options,
          counterpart: z.string().nullable().optional().describe("Slug of the post in the other language to link to, or null to unlink"),
        }),
        typo: z
          .boolean()
          .optional()
          .describe("True when only typos are corrected. A post that was published before then keeps its revised date"),
      }),
      annotations: WRITES,
    },
    ({ changes, typo = false, ...post }) =>
      attempt(async () => {
        const saved = await drafts.edit(post, changes, { typo });
        return { posts: [summary(saved)], reminder: await drafts.reminder(saved) };
      }),
  );

  server.registerTool(
    "add_tag",
    {
      title: "Add a tag",
      description: "Adds a tag with its name in both languages. Check list_tags first for one that already fits.",
      inputSchema: z.strictObject({ slug, tr: z.string().describe("Turkish name"), en: z.string().describe("English name") }),
      annotations: WRITES,
    },
    (tag) => attempt(() => addTag(db, tag)),
  );

  return server;
}
