import type { APIContext } from "astro";
import { env } from "cloudflare:workers";
import { SITE } from "~/consts";
import { shareImageKey } from "~/lib/share-image";

/** The post's share image, put in R2 by `pnpm og`. A post without one gets the site's own. */
export const GET = async ({ params, redirect }: APIContext) => {
  const image = await env.SHARE_IMAGES.get(shareImageKey(params.lang!, params.slug!));
  if (!image) return redirect(SITE.ogImage, 302);
  return new Response(image.body, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600",
      ETag: image.httpEtag,
    },
  });
};
