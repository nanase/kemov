-- Undoes 0019_add_genet_stream_deleted_version.sql.
--
-- Read docs/guides/recovery.md first.
--
-- The code this rolls back to neither reads nor writes the table, so
-- nothing is lost but the versions it kept.

DROP TABLE genet_stream_deleted_version;

DELETE FROM d1_migrations WHERE name = '0019_add_genet_stream_deleted_version.sql';
