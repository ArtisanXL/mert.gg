import type { APIContext } from "astro";
import { SITE } from "~/consts";

/**
 * Share images are static files made by `pnpm og`, served before the Worker
 * runs. This only answers for a post that has no image yet.
 */
export const GET = ({ redirect }: APIContext) => redirect(SITE.ogImage, 302);
