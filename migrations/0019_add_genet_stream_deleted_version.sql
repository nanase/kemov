-- The last `edit_version` of each `genet_stream` the admin site deleted (#317).
--
-- A stream's video_id is the caller's own choice, so a deleted stream can be
-- created again under the same id. Its row then started at version 0 again,
-- the same version a screen that read the deleted row may still hold, and
-- that screen's save, publish, withdrawal or delete went through on the new
-- row. A delete now keeps the version it deleted at here, and a create under
-- the same id starts one past it: no screen can hold the version the new row
-- is at.
CREATE TABLE genet_stream_deleted_version (
  video_id     TEXT NOT NULL PRIMARY KEY,
  edit_version INTEGER NOT NULL CHECK (edit_version >= 0)
) STRICT, WITHOUT ROWID;
