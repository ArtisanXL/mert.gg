/** The names of the live database and bucket, from the configuration of the Worker. */
import config from "../../cloudflare.config.ts";

const { DB, SHARE_IMAGES } = config({ isPreview: false, mode: undefined }).worker.env;

export const databaseId = DB.id!;
export const bucket = SHARE_IMAGES.name!;
