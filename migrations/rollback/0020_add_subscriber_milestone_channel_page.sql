-- Undoes 0020_add_subscriber_milestone_channel_page.sql.
--
-- Read docs/guides/recovery.md first.
--
-- subscriber_milestone is rebuilt back to the CHECK 0010 gave it, the same
-- way 0020 rebuilt it. That CHECK cannot hold `channel_page`, so every such
-- milestone becomes `listener`: this file LOSES which milestones were read
-- off the channel page. Every row is copied with its own id, and the rows
-- pointing at them are taken aside and put back as 0020 does.
--
-- `revision` is append-only, so a `publish` whose body says `channel_page`
-- keeps saying it. Withdraw every such milestone before running this: the
-- page this rolls back to refuses the whole JSON over an announcer it does
-- not know, and the next 「いま公開する」 would write one.

CREATE TABLE subscriber_milestone_source_aside AS SELECT * FROM subscriber_milestone_source;

DELETE FROM subscriber_milestone_source;

CREATE TABLE subscriber_milestone_new (
  milestone_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id       TEXT NOT NULL REFERENCES channel (channel_id),
  date_precision   TEXT NOT NULL CHECK (date_precision IN ('day', 'month')),
  -- The Japan-time calendar date. 'YYYY-MM' when date_precision is 'month'.
  reached_date     TEXT NOT NULL
    CHECK (CASE date_precision
             WHEN 'day'   THEN strftime('%Y-%m-%d', reached_date) IS reached_date
             WHEN 'month' THEN strftime('%Y-%m', reached_date || '-01') IS reached_date
           END),
  subscriber_count INTEGER NOT NULL CHECK (subscriber_count > 0),
  -- Who announced the number. A listener's post is accepted as a source, but
  -- its URL is never published (#225's decision 3).
  announced_by     TEXT NOT NULL CHECK (announced_by IN ('member', 'official', 'listener')),
  -- Optional. The worker accepts only an event whose kind is 'milestone'.
  event_id         INTEGER REFERENCES footprints_event (event_id),
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'published')),
  -- Never published.
  memo             TEXT,
  created_via      TEXT NOT NULL DEFAULT 'claude_code' CHECK (created_via IN ('claude_code', 'admin')),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', created_at) IS created_at AND substr(created_at, 12, 2) <> '24'),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', updated_at) IS updated_at AND substr(updated_at, 12, 2) <> '24'),
  edit_version     INTEGER NOT NULL DEFAULT 0 CHECK (edit_version >= 0)
) STRICT;

INSERT INTO subscriber_milestone_new
  (milestone_id, channel_id, date_precision, reached_date, subscriber_count, announced_by, event_id, status, memo,
   created_via, created_at, updated_at, edit_version)
  SELECT milestone_id, channel_id, date_precision, reached_date, subscriber_count,
         CASE announced_by WHEN 'channel_page' THEN 'listener' ELSE announced_by END,
         event_id, status, memo, created_via, created_at, updated_at, edit_version
    FROM subscriber_milestone
   ORDER BY milestone_id;

DELETE FROM sqlite_sequence WHERE name = 'subscriber_milestone_new';

INSERT INTO sqlite_sequence (name, seq)
  SELECT 'subscriber_milestone_new', seq FROM sqlite_sequence WHERE name = 'subscriber_milestone';

DROP TABLE subscriber_milestone;

ALTER TABLE subscriber_milestone_new RENAME TO subscriber_milestone;

INSERT INTO subscriber_milestone_source SELECT * FROM subscriber_milestone_source_aside;

DROP TABLE subscriber_milestone_source_aside;

DELETE FROM d1_migrations WHERE name = '0020_add_subscriber_milestone_channel_page.sql';
