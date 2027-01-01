/** `save-post.ts` with the renderers, the bucket and the page cache of the Worker. */
import { createRenderer } from "./markdown.ts";
import { createPostSaver, type SavingTools } from "./save-post.ts";
import { shareImageDrawing } from "./share-image-worker.ts";

let renderer: ReturnType<typeof createRenderer> | undefined;

export const postSaver = (env: Pick<Env, "DB" | "SHARE_IMAGES">, clearPages: SavingTools["clearPages"]) =>
  createPostSaver({
    db: env.DB,
    images: env.SHARE_IMAGES,
    render: async (markdown) => (await (renderer ??= createRenderer()))(markdown),
    draw: async (input) => (await shareImageDrawing())(input),
    clearPages,
  });
