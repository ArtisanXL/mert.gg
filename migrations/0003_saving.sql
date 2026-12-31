ALTER TABLE posts ADD COLUMN first_published_at TEXT;
UPDATE posts SET first_published_at = published_at WHERE status = 'published';

ALTER TABLE posts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE pages ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE topics ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tags ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE previous_copies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('post', 'page', 'topic', 'tag')),
  subject TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX previous_copies_subject ON previous_copies (kind, subject, id DESC);

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  change TEXT NOT NULL CHECK (json_valid(change)),
  created_at TEXT NOT NULL,
  applied_at TEXT
);
