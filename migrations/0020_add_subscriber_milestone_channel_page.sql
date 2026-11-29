-- An announcer for a count read off the member's YouTube channel page (#318).
--
-- Nobody announced such a number: a listener looked at the channel page and
-- saw it. It needs no source to be published, its URLs are never published,
-- and it is known to the day (#318). The table's CHECK below holds it to
-- `day`, as the worker does.
--
-- SQLite cannot change a CHECK in place, so the table is rebuilt: a new one
-- with the wider CHECK, every row copied across with its own id, the old one
-- dropped and the new one renamed. Every column, default and other CHECK is
-- written out again as 0010_add_subscriber_milestone.sql and
-- 0017_add_edit_version.sql left them, `review` included (see 0015).
--
-- subscriber_milestone_source points at this table by foreign key. Dropping a
-- table its rows point at counts each of them as a broken foreign key, and
-- renaming the new table into its place does not uncount them, so they are
-- taken aside before the drop and put back after the rename, as 0012 does.
-- Copied with `*`, so the copy is the table as it stands.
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
  -- its URL is never published (#225's decision 3). `channel_page` is a count
  -- a listener read off the channel page (#318).
  announced_by     TEXT NOT NULL CHECK (announced_by IN ('member', 'official', 'listener', 'channel_page')),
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
  edit_version     INTEGER NOT NULL DEFAULT 0 CHECK (edit_version >= 0),
  CHECK (announced_by <> 'channel_page' OR date_precision = 'day')
) STRICT;

INSERT INTO subscriber_milestone_new
  (milestone_id, channel_id, date_precision, reached_date, subscriber_count, announced_by, event_id, status, memo,
   created_via, created_at, updated_at, edit_version)
  SELECT milestone_id, channel_id, date_precision, reached_date, subscriber_count, announced_by, event_id, status, memo,
         created_via, created_at, updated_at, edit_version
    FROM subscriber_milestone
   ORDER BY milestone_id;

-- The next id handed out must stay where it was: an id handed out a second
-- time would collide with the history `revision` keeps under it.
DELETE FROM sqlite_sequence WHERE name = 'subscriber_milestone_new';

INSERT INTO sqlite_sequence (name, seq)
  SELECT 'subscriber_milestone_new', seq FROM sqlite_sequence WHERE name = 'subscriber_milestone';

DROP TABLE subscriber_milestone;

-- subscriber_milestone_source's foreign key names `subscriber_milestone`, so
-- once this is renamed it points at it again.
ALTER TABLE subscriber_milestone_new RENAME TO subscriber_milestone;

INSERT INTO subscriber_milestone_source SELECT * FROM subscriber_milestone_source_aside;

DROP TABLE subscriber_milestone_source_aside;
