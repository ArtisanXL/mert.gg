/** Where a post's share image is kept in R2. The same path as its address. */
export const shareImageKey = (locale: string, slug: string) => `${locale}/blog/${slug}/og.png`;

/** A share image has room for this many tags. */
export const TAGS_ON_IMAGE = 2;
