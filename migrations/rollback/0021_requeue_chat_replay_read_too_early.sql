-- Undoes 0021_requeue_chat_replay_read_too_early.sql.
--
-- Read docs/guides/recovery.md first.
--
-- Only the record of the migration is undone. The streams it put back in the
-- queue stay there or keep the count they have since been given, since which of
-- them had been settled as having no replay was not kept.
--
-- The worker this rolls back to settles a stream on the first answer without a
-- replay, the ones the newer worker was waiting on included. Rolling forward
-- again applies 0021 again, which puts them back.

DELETE FROM d1_migrations WHERE name = '0021_requeue_chat_replay_read_too_early.sql';
