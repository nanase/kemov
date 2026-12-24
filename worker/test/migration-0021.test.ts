import { env } from 'cloudflare:test';

import { clearEverything } from './reset-db';

/**
 * migrations/0021_requeue_chat_replay_read_too_early.sql runs on empty tables
 * when a test file starts; this runs it again on settled streams, the way
 * production has them.
 */

beforeEach(clearEverything);

const MIGRATION = env.TEST_MIGRATIONS.find(({ name }) => name === '0021_requeue_chat_replay_read_too_early.sql')!;

const SETTLED_AT = '2026-12-01T00:00:00Z';

interface Stream {
  endedAt?: string | null;
  availability?: string;
  messages?: number | null;
  kind?: string;
  state?: string;
}

async function insertStream(
  videoId: string,
  {
    endedAt = '2026-11-01T00:00:00Z',
    availability = 'public',
    messages = null,
    kind = 'chat_replay',
    state = 'unavailable',
  }: Stream = {},
): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO video (video_id, channel_id, title, published_at, availability, live_broadcast_content,
                          actual_end_time, chat_message_count, fetched_at)
       VALUES (?1, 'UCtest', ?1, '2026-01-01T00:00:00Z', ?2, 'none', ?3, ?4, '2026-01-01T00:00:00Z')`,
    ).bind(videoId, availability, endedAt, messages),
    env.DB.prepare(
      `INSERT INTO collect_task (kind, target_id, state, attempts, next_attempt_at, updated_at)
       VALUES (?1, ?2, ?3, 2, NULL, ?4)`,
    ).bind(kind, videoId, state, SETTLED_AT),
  ]);
}

describe('migration 0021', () => {
  test('puts back only the streams that were asked for too early', async () => {
    await env.DB.prepare(
      `INSERT INTO channel (channel_id, name, fullname, color_key, color_sub, color_light, color_back,
                            activity_start_date)
       VALUES ('UCtest', 'UCtest', 'UCtest', '#000000', '#000000', '#000000', '#000000', '2021-01-01')`,
    ).run();
    await insertStream('early');
    await insertStream('first-day', { endedAt: '2026-09-10T00:00:00Z' });
    await insertStream('before', { endedAt: '2026-09-09T23:59:59Z' });
    await insertStream('counted', { state: 'done', messages: 5 });
    await insertStream('gone', { availability: 'private' });
    await insertStream('other-job', { kind: 'video_update' });
    await env.DB.prepare(
      `INSERT INTO chat_author (video_id, author_id) VALUES ('early', 'author-1'), ('before', 'author-1')`,
    ).run();

    await env.DB.batch(MIGRATION.queries.map((query) => env.DB.prepare(query)));

    const { results } = await env.DB.prepare(
      'SELECT target_id, state, attempts, next_attempt_at, updated_at FROM collect_task ORDER BY target_id',
    ).all<{ target_id: string; state: string; attempts: number; next_attempt_at: string | null; updated_at: string }>();

    expect(Object.fromEntries(results.map((row) => [row.target_id, row.state]))).toEqual({
      before: 'unavailable',
      counted: 'done',
      early: 'pending',
      'first-day': 'pending',
      gone: 'unavailable',
      'other-job': 'unavailable',
    });

    for (const row of results.filter(({ state }) => state === 'pending')) {
      expect(row.attempts).toEqual(0);
      expect(Date.parse(row.next_attempt_at!) - Date.parse(row.updated_at)).toEqual(60 * 60_000);
    }

    // Left by a count that was given up part-way; one starting over must not
    // add to it.
    expect((await env.DB.prepare('SELECT video_id FROM chat_author').all()).results).toEqual([{ video_id: 'before' }]);

    expect(results.filter(({ state }) => state !== 'pending').every((row) => row.updated_at === SETTLED_AT)).toBe(true);
  });
});
