-- Undoes 0021_requeue_chat_replay_read_too_early.sql.
--
-- Read docs/guides/recovery.md first.
--
-- Only the record of the migration is undone. The streams it put back in the
-- queue stay there or keep the count they have since been given: both are
-- right for the worker this rolls back to, and which of them had been settled
-- as having no replay was not kept.

DELETE FROM d1_migrations WHERE name = '0021_requeue_chat_replay_read_too_early.sql';
