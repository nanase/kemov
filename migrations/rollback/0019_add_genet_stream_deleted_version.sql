-- Undoes 0019_add_genet_stream_deleted_version.sql.
--
-- Read docs/guides/recovery.md first.
--
-- The code this rolls back to neither reads nor writes the table. The
-- versions it kept are lost with it: once 0019 is applied again, a stream
-- deleted before this runs and created again under the same video ID
-- starts at 0, and #317's guard does not hold for it.

DROP TABLE genet_stream_deleted_version;

DELETE FROM d1_migrations WHERE name = '0019_add_genet_stream_deleted_version.sql';
