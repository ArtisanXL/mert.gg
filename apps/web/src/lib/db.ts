import { env } from 'cloudflare:workers';

export interface Post {
  id: number;
  slug: string;
  title: string;
  excerpt: string;
  topic: string;
  tags: string[];
  publishedAt: string;
  contentMd: string;
}

export interface AdjacentPost {
  slug: string;
  title: string;
}

interface PostTagRow {
  id: number;
  slug: string;
  title: string;
  excerpt: string;
  topic: string;
  published_at: string;
  content_md: string;
  tag_name: string | null;
}

function groupPostRows(rows: PostTagRow[]): Post[] {
  const byId = new Map<number, Post>();
  for (const row of rows) {
    let post = byId.get(row.id);
    if (!post) {
      post = {
        id: row.id,
        slug: row.slug,
        title: row.title,
        excerpt: row.excerpt,
        topic: row.topic,
        publishedAt: row.published_at,
        contentMd: row.content_md,
        tags: [],
      };
      byId.set(row.id, post);
    }
    if (row.tag_name) post.tags.push(row.tag_name);
  }
  return [...byId.values()];
}

const POST_WITH_TAGS_SELECT = `
  SELECT p.id, p.slug, p.title, p.excerpt, p.topic, p.published_at, p.content_md, t.name AS tag_name
  FROM posts p
  LEFT JOIN post_tags pt ON pt.post_id = p.id
  LEFT JOIN tags t ON t.id = pt.tag_id
`;

export async function getFeaturedPosts(limit: number): Promise<Post[]> {
  const { results } = await env.DB.prepare(
    `${POST_WITH_TAGS_SELECT} WHERE p.id IN (
       SELECT id FROM posts WHERE status = 'published' AND is_featured = 1
       ORDER BY published_at DESC, id ASC LIMIT ?
     ) ORDER BY p.published_at DESC, p.id ASC`
  ).bind(limit).all<PostTagRow>();
  return groupPostRows(results);
}

export async function getFeedPosts(limit: number): Promise<Post[]> {
  const { results } = await env.DB.prepare(
    `${POST_WITH_TAGS_SELECT} WHERE p.id IN (
       SELECT id FROM posts WHERE status = 'published'
       ORDER BY published_at DESC, id ASC LIMIT ?
     ) ORDER BY p.published_at DESC, p.id ASC`
  ).bind(limit).all<PostTagRow>();
  return groupPostRows(results);
}

export async function getPostBySlug(slug: string): Promise<Post | null> {
  const { results } = await env.DB.prepare(
    `${POST_WITH_TAGS_SELECT} WHERE p.slug = ? AND p.status = 'published'`
  ).bind(slug).all<PostTagRow>();

  const posts = groupPostRows(results);
  return posts[0] ?? null;
}

export async function getAdjacentPosts(
  publishedAt: string,
  id: number
): Promise<{ prev: AdjacentPost | null; next: AdjacentPost | null }> {
  const [prev, next] = await Promise.all([
    env.DB.prepare(
      `SELECT slug, title FROM posts WHERE status = 'published' AND (published_at < ? OR (published_at = ? AND id < ?)) ORDER BY published_at DESC, id DESC LIMIT 1`
    ).bind(publishedAt, publishedAt, id).first<AdjacentPost>(),
    env.DB.prepare(
      `SELECT slug, title FROM posts WHERE status = 'published' AND (published_at > ? OR (published_at = ? AND id > ?)) ORDER BY published_at ASC, id ASC LIMIT 1`
    ).bind(publishedAt, publishedAt, id).first<AdjacentPost>(),
  ]);
  return { prev, next };
}
