CREATE TABLE deleted_content_new (
  copy INTEGER PRIMARY KEY REFERENCES previous_copies(id),
  kind TEXT NOT NULL CHECK (kind IN ('post', 'topic', 'tag')),
  subject TEXT NOT NULL,
  address TEXT NOT NULL,
  revision INTEGER NOT NULL,
  was_published INTEGER NOT NULL
);
INSERT INTO deleted_content_new (copy, kind, subject, address, revision, was_published)
SELECT copy, kind, subject, address, revision, was_published FROM deleted_content;
DROP TABLE deleted_content;
ALTER TABLE deleted_content_new RENAME TO deleted_content;
CREATE INDEX deleted_content_address ON deleted_content (kind, address);
