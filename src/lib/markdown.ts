import { createMarkdownProcessor, type RemarkPlugin } from "@astrojs/markdown-remark";

export interface Rendered {
  html: string;
  /** Every piece of HTML that the Markdown itself has, comments included, as it is written. Code is none. */
  rawHtml: string[];
}

export type Render = (markdown: string) => Promise<Rendered>;

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

const rawHtmlIn = ({ type, value, children = [] }: MarkdownNode): string[] =>
  type === "html" ? [value ?? ""] : children.flatMap(rawHtmlIn);

const collectRawHtml: RemarkPlugin = () => (tree, file) => {
  file.data.astro!.frontmatter!.rawHtml = rawHtmlIn(tree as MarkdownNode);
};

/** Same Markdown pipeline and code themes the site has always used. */
export async function createRenderer(): Promise<Render> {
  const processor = await createMarkdownProcessor({
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: true,
    },
    remarkPlugins: [collectRawHtml],
  });
  return async (markdown) => {
    const { code, metadata } = await processor.render(markdown);
    return { html: code, rawHtml: metadata.frontmatter.rawHtml as string[] };
  };
}
