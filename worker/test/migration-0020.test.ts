import { env } from 'cloudflare:test';

import { clearEverything } from './reset-db';

/**
 * migrations/0020_add_subscriber_milestone_channel_page.sql rebuilds a table
 * that subscriber_milestone_source points at by foreign key. Every test file
 * starts from empty tables, so the migration has already run on nothing; this
 * runs it again on rows that the sources point at, the way production has
 * them.
 */

beforeEach(clearEverything);

const MIGRATION = env.TEST_MIGRATIONS.find(({ name }) => name === '0020_add_subscriber_milestone_channel_page.sql')!;

async function seed(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO channel (channel_id, name, fullname, color_key, color_sub, color_light, color_back, activity_start_date)
       VALUES ('UCa', 'a', 'a', '#000000', '#000000', '#000000', '#000000', '2021-06-11')`,
    ),
    env.DB.prepare(
      `INSERT INTO footprints_event (event_id, date_precision, start_date, kind, title)
       VALUES (271, 'day', '2026-06-11', 'milestone', '登録者数 10 万人')`,
    ),
    env.DB.prepare(
      `INSERT INTO subscriber_milestone
         (milestone_id, channel_id, date_precision, reached_date, subscriber_count, announced_by, event_id, status,
          memo, created_via, edit_version)
       VALUES (12, 'UCa', 'day', '2026-06-11', 100000, 'member', 271, 'published', 'メモ', 'admin', 3)`,
    ),
    env.DB.prepare(
      `INSERT INTO subscriber_milestone (milestone_id, channel_id, date_precision, reached_date, subscriber_count, announced_by)
       VALUES (40, 'UCa', 'month', '2022-03', 5000, 'listener')`,
    ),
    env.DB.prepare(
      `INSERT INTO subscriber_milestone_source (milestone_id, position, url, title)
       VALUES (12, 1, 'https://example.com/a', NULL), (12, 2, 'https://example.org/b', 'b'),
              (40, 1, 'https://x.com/someone/status/1', NULL)`,
    ),
  ]);
}

/** The rebuilt table and the table that points at it. */
async function everyRow(): Promise<Record<string, unknown[]>> {
  const tables = ['subscriber_milestone', 'subscriber_milestone_source'];
  const rows = await Promise.all(tables.map((table) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()));

  return Object.fromEntries(tables.map((table, index) => [table, rows[index]!.results]));
}

async function runMigration(): Promise<void> {
  await env.DB.batch(MIGRATION.queries.map((query) => env.DB.prepare(query)));
}

function insertMilestone(announcedBy: string, datePrecision: string, reachedDate: string) {
  return env.DB.prepare(
    `INSERT INTO subscriber_milestone (channel_id, date_precision, reached_date, subscriber_count, announced_by)
     VALUES ('UCa', ?1, ?2, 1000, ?3)`,
  )
    .bind(datePrecision, reachedDate, announcedBy)
    .run();
}

describe('migration 0020', () => {
  test('keeps every row, the sources pointing at them, and the next id', async () => {
    await seed();

    const before = await everyRow();

    await runMigration();

    expect(await everyRow()).toEqual(before);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect(
      await env.DB.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'subscriber_milestone'").first<{
        seq: number;
      }>(),
    ).toEqual({ seq: 40 });
    expect(
      await env.DB.prepare("SELECT count(*) AS n FROM sqlite_sequence WHERE name = 'subscriber_milestone_new'").first(),
    ).toEqual({ n: 0 });
    expect(await env.DB.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name GLOB '*_aside'").first()).toEqual({
      n: 0,
    });
  });

  test('takes channel_page to the day, and refuses it to the month or an announcer it does not know', async () => {
    await seed();
    await runMigration();

    await insertMilestone('channel_page', 'day', '2026-11-28');

    await expect(insertMilestone('channel_page', 'month', '2026-11')).rejects.toThrow(/CHECK/);
    await expect(insertMilestone('fan', 'day', '2026-11-28')).rejects.toThrow(/CHECK/);
    await insertMilestone('listener', 'month', '2026-11');
  });

  test('still refuses a source for a milestone that does not exist', async () => {
    await seed();
    await runMigration();

    await expect(
      env.DB.prepare(
        `INSERT INTO subscriber_milestone_source (milestone_id, position, url) VALUES (999, 1, 'https://example.com/')`,
      ).run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});
