/** `save-post.ts` with the renderers, the bucket and the page cache of the Worker. */
import { cache } from "cloudflare:workers";
import { createRenderer } from "./markdown.ts";
import { createPostSaver } from "./save-post.ts";
import { shareImageDrawing } from "./share-image-worker.ts";

let renderer: ReturnType<typeof createRenderer> | undefined;

/** Any page can list a post, so all of them go. Throws when Cloudflare refuses. `astro dev` has no such cache. */
async function clearPages(): Promise<void> {
  if (import.meta.env.DEV) return;
  const { success, errors } = await cache.purge({ purgeEverything: true });
  if (!success) throw new Error(`The page cache was not cleared: ${JSON.stringify(errors)}`);
}

export const postSaver = (env: Pick<Env, "DB" | "SHARE_IMAGES">) =>
  createPostSaver({
    db: env.DB,
    images: env.SHARE_IMAGES,
    render: async (markdown) => (await (renderer ??= createRenderer()))(markdown),
    draw: async (input) => (await shareImageDrawing())(input),
    clearPages,
  });
