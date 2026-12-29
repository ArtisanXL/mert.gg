-- Old mert.gg content is bilingual: a slug is unique per locale, not globally
-- (`cold-start` exists in both), tag labels are localised, and page copy and
-- topics live next to the posts. SQLite can't drop a UNIQUE constraint, so
-- `posts` and `tags` are rebuilt; rows already there are kept as Turkish.

CREATE TABLE posts_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  locale TEXT NOT NULL CHECK (locale IN ('tr', 'en')),
  slug TEXT NOT NULL,
  -- Same key on the Turkish and English version of a post.
  translation_key TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  content_md TEXT NOT NULL,
  -- Rendered by scripts/import-content.mjs, so the Worker never highlights code.
  content_html TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  is_featured INTEGER NOT NULL DEFAULT 0,
  noindex INTEGER NOT NULL DEFAULT 0,
  canonical_url TEXT,
  image TEXT,
  published_at TEXT,
  -- Shown to readers and search engines; not the row's own timestamp.
  revised_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (locale, slug)
);

INSERT INTO posts_new (id, locale, slug, title, description, content_md, status, is_featured, published_at, created_at, updated_at)
SELECT id, 'tr', slug, title, excerpt, content_md, status, is_featured, published_at, created_at, updated_at FROM posts;

CREATE TABLE tags_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  label_tr TEXT NOT NULL,
  label_en TEXT NOT NULL
);

INSERT INTO tags_new (id, slug, label_tr, label_en) SELECT id, slug, name, name FROM tags;

-- `post_tags` points at both tables, so it goes first and comes back last.
CREATE TABLE post_tags_copy AS SELECT post_id, tag_id FROM post_tags;
DROP TABLE post_tags;
DROP TABLE posts;
DROP TABLE tags;
ALTER TABLE posts_new RENAME TO posts;
ALTER TABLE tags_new RENAME TO tags;

CREATE TABLE post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, tag_id)
);
INSERT INTO post_tags (post_id, tag_id) SELECT post_id, tag_id FROM post_tags_copy;
DROP TABLE post_tags_copy;

CREATE INDEX posts_published ON posts (locale, status, published_at DESC);
CREATE INDEX posts_translation ON posts (translation_key, locale);

-- Hand-written pages: home, about, cv, colophon. `body` is the page's copy as JSON.
CREATE TABLE pages (
  locale TEXT NOT NULL CHECK (locale IN ('tr', 'en')),
  slug TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (locale, slug)
);

-- A post belongs to a topic when it has every tag in `match_all`
-- and, if `match_any` isn't empty, at least one tag from it.
CREATE TABLE topics (
  slug TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  match_all TEXT NOT NULL CHECK (json_valid(match_all)),
  match_any TEXT NOT NULL CHECK (json_valid(match_any))
);

CREATE TABLE topic_texts (
  topic_slug TEXT NOT NULL REFERENCES topics(slug) ON DELETE CASCADE,
  locale TEXT NOT NULL CHECK (locale IN ('tr', 'en')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  intro TEXT NOT NULL,
  PRIMARY KEY (topic_slug, locale)
);
