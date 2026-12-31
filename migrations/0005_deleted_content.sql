CREATE TABLE deleted_content (
  kind TEXT NOT NULL CHECK (kind IN ('post', 'topic', 'tag')),
  subject TEXT NOT NULL,
  address TEXT NOT NULL,
  revision INTEGER NOT NULL,
  copy INTEGER NOT NULL UNIQUE REFERENCES previous_copies(id),
  was_published INTEGER NOT NULL,
  PRIMARY KEY (kind, subject)
);
CREATE INDEX deleted_content_address ON deleted_content (kind, address);
