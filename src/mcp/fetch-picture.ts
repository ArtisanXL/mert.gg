/** Gets a picture from an address on another site. */
import type { Pictures, StoredPicture } from "~/lib/pictures";
import { SaveRefused } from "~/lib/save-post";
import { isHiddenHost } from "./host.ts";

/** `fetch`, for requests to other sites. */
export type FetchElsewhere = (address: string, init: RequestInit) => Promise<Response>;

const MAX_REDIRECTS = 3;
export const REDIRECTS = [301, 302, 303, 307, 308];
const TIMEOUT = 30_000;

/** Only types that can be stored: a site that offers several then doesn't send AVIF. */
const ACCEPT = "image/webp, image/png, image/jpeg, image/gif, image/heic, image/tiff";

const refuse = (reason: string) => new SaveRefused("invalid", reason);

function checked(address: string, base?: URL): URL {
  if (!URL.canParse(address, base)) throw refuse("This is not a whole address, such as https://example.com/picture.jpg.");
  const url = new URL(address, base);
  const which = base ? "The address leads on to one that" : "The address";
  if (url.protocol !== "https:") throw refuse(`${which} does not start with https://.`);
  if (url.username || url.password) throw refuse(`${which} has a name or password in it.`);
  if (isHiddenHost(url.hostname)) throw refuse(`${which} is on a part of mert.gg that is not open to readers.`);
  return url;
}

async function open(first: URL, fetchElsewhere: FetchElsewhere): Promise<Response> {
  const signal = AbortSignal.timeout(TIMEOUT);
  let url = first;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await fetchElsewhere(url.href, { redirect: "manual", headers: { Accept: ACCEPT }, signal }).catch(() => {
      throw refuse(`${url.hostname} did not answer.`);
    });
    if (response.ok) return response;
    await response.body?.cancel();
    const next = REDIRECTS.includes(response.status) ? response.headers.get("Location") : null;
    if (next === null) throw refuse(`${url.hostname} answered with ${response.status} instead of a picture.`);
    url = checked(next, url);
  }
  throw refuse("The address has more than three redirects.");
}

/** A file name as it was before it was encoded for an address or a header. Null when it is empty. */
export function decodedName(name: string): string | null {
  try {
    return decodeURIComponent(name) || null;
  } catch {
    return name;
  }
}

const fileNameIn = ({ pathname }: URL) => decodedName(pathname.slice(pathname.lastIndexOf("/") + 1));

export async function fetchPicture(address: string, tools: { pictures: Pictures; fetchElsewhere: FetchElsewhere }): Promise<StoredPicture> {
  const url = checked(address);
  const response = await open(url, tools.fetchElsewhere);
  return tools.pictures.add(response.body, { fileName: fileNameIn(url) });
}
