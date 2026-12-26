PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS storage_records (
  id TEXT PRIMARY KEY NOT NULL,
  updated_at TEXT NOT NULL,
  data_json TEXT NOT NULL CHECK(json_valid(data_json))
);
CREATE TABLE IF NOT EXISTS storage_record_blobs (
  record_id TEXT NOT NULL REFERENCES storage_records(id) ON DELETE CASCADE,
  blob_id TEXT NOT NULL,
  PRIMARY KEY(record_id, blob_id)
);
CREATE INDEX IF NOT EXISTS storage_blob_refs_idx ON storage_record_blobs(blob_id);
CREATE TABLE IF NOT EXISTS storage_blobs (
  id TEXT PRIMARY KEY NOT NULL,
  mime_type TEXT NOT NULL
);
PRAGMA user_version = 1;
