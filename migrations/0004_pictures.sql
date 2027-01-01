CREATE TABLE pictures (
  address TEXT PRIMARY KEY,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  file_name TEXT,
  created_at TEXT NOT NULL,
  upload_link TEXT
);
