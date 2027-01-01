CREATE TABLE schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publish_at TEXT NOT NULL,
  posts TEXT NOT NULL CHECK (json_array_length(posts) BETWEEN 1 AND 2),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'refused', 'missed', 'published')),
  reason TEXT,
  share_images TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(share_images)),
  clear_pages INTEGER NOT NULL DEFAULT 0
);
