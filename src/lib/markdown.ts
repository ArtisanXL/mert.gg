import { createMarkdownProcessor } from "@astrojs/markdown-remark";

/** Same Markdown pipeline and code themes the site has always used. */
export async function createRenderer(): Promise<(markdown: string) => Promise<string>> {
  const processor = await createMarkdownProcessor({
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: true,
    },
  });
  return async (markdown) => (await processor.render(markdown)).code;
}
