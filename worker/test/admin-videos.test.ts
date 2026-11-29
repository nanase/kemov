import { env } from 'cloudflare:test';

import { listVideos } from '../src/admin/videos';
import { clearEverything } from './reset-db';

beforeEach(clearEverything);

async function insertChannel(channelId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO channel (channel_id, name, fullname, color_key, color_sub, color_light, color_back, activity_start_date)
     VALUES (?1, ?1, ?1, '#000000', '#000000', '#000000', '#000000', '2021-01-01')
     ON CONFLICT (channel_id) DO NOTHING`,
  )
    .bind(channelId)
    .run();
}

async function insertVideo(
  videoId: string,
  channelId: string,
  title: string,
  overrides: { publishedAt?: string; type?: string | null; availability?: string } = {},
): Promise<void> {
  await insertChannel(channelId);
  await env.DB.prepare(
    `INSERT INTO video (video_id, channel_id, title, published_at, availability, live_broadcast_content, type, fetched_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 'none', ?6, ?4)`,
  )
    .bind(
      videoId,
      channelId,
      title,
      overrides.publishedAt ?? '2026-09-01T00:00:00Z',
      overrides.availability ?? 'public',
      overrides.type === undefined ? 'streaming' : overrides.type,
    )
    .run();
}

describe('listVideos', () => {
  test('lists every video, newest published first', async () => {
    await insertVideo('vid1', 'UCaaa', 'older', { publishedAt: '2026-08-01T00:00:00Z' });
    await insertVideo('vid2', 'UCaaa', 'newer', { publishedAt: '2026-09-01T00:00:00Z' });

    const response = await listVideos(env, null, null, null, null, null);
    const body = (await response.json()) as { videos: { videoId: string }[] };

    expect(body.videos.map((v) => v.videoId)).toEqual(['vid2', 'vid1']);
  });

  test('narrows by a substring of title', async () => {
    await insertVideo('vid1', 'UCaaa', 'ジェネットの歌枠');
    await insertVideo('vid2', 'UCaaa', '別の配信');

    const response = await listVideos(env, 'ジェネット', null, null, null, null);
    const body = (await response.json()) as { videos: { videoId: string }[] };

    expect(body.videos.map((v) => v.videoId)).toEqual(['vid1']);
  });

  test('narrows by channelId', async () => {
    await insertVideo('vid1', 'UCaaa', 'x');
    await insertVideo('vid2', 'UCbbb', 'y');

    const response = await listVideos(env, null, 'UCaaa', null, null, null);
    const body = (await response.json()) as { videos: { videoId: string }[] };

    expect(body.videos.map((v) => v.videoId)).toEqual(['vid1']);
  });

  test('refuses an unknown channelId with 400', async () => {
    const response = await listVideos(env, null, 'UCnope', null, null, null);

    expect(response.status).toEqual(400);
    expect(await response.json()).toEqual({
      error: 'このメンバーが見つかりません',
      detail: 'unknown channelId: UCnope',
    });
  });

  test('marks a video that has an override', async () => {
    await insertVideo('vid1', 'UCaaa', 'x');
    await env.DB.prepare(
      `INSERT INTO video_override (video_id, title, type, availability, memo, updated_at)
       VALUES ('vid1', '上書き後の題', NULL, NULL, NULL, '2026-09-01T00:00:00Z')`,
    ).run();

    const response = await listVideos(env, null, null, null, null, null);
    const body = (await response.json()) as { videos: { videoId: string; hasOverride: boolean }[] };

    expect(body.videos).toEqual([expect.objectContaining({ videoId: 'vid1', hasOverride: true })]);
  });

  test('does not mark a video with no override', async () => {
    await insertVideo('vid1', 'UCaaa', 'x');

    const response = await listVideos(env, null, null, null, null, null);
    const body = (await response.json()) as { videos: { hasOverride: boolean }[] };

    expect(body.videos[0]!.hasOverride).toEqual(false);
  });

  test('defaults to 50, refuses a limit above 100', async () => {
    expect((await listVideos(env, null, null, '101', null, null)).status).toEqual(400);
    expect((await listVideos(env, null, null, '100', null, null)).status).toEqual(200);
    expect((await listVideos(env, null, null, '0', null, null)).status).toEqual(400);
  });

  test('respects a limit within range', async () => {
    for (let i = 0; i < 5; i++) await insertVideo(`vid${i}`, 'UCaaa', `x${i}`);

    const response = await listVideos(env, null, null, '2', null, null);
    const body = (await response.json()) as { videos: unknown[] };

    expect(body.videos).toHaveLength(2);
  });

  describe('sort and dir', () => {
    async function ids(sort: string | null, dir: string | null, limit: string | null = null): Promise<string[]> {
      const response = await listVideos(env, null, null, limit, sort, dir);
      const body = (await response.json()) as { videos: { videoId: string }[] };

      return body.videos.map((v) => v.videoId);
    }

    async function override(videoId: string): Promise<void> {
      await env.DB.prepare(
        `INSERT INTO video_override (video_id, title, type, availability, memo, updated_at)
         VALUES (?1, 't', NULL, NULL, NULL, '2026-09-01T00:00:00Z')`,
      )
        .bind(videoId)
        .run();
    }

    test('sorts the whole list before taking the page, not the page alone', async () => {
      await insertVideo('old', 'UCaaa', 'x', { publishedAt: '2026-01-01T00:00:00Z' });
      await insertVideo('mid', 'UCaaa', 'x', { publishedAt: '2026-05-01T00:00:00Z' });
      await insertVideo('new', 'UCaaa', 'x', { publishedAt: '2026-09-01T00:00:00Z' });

      expect(await ids('publishedAt', 'asc', '1')).toEqual(['old']);
      expect(await ids('publishedAt', 'desc', '1')).toEqual(['new']);
    });

    test('sorts by title, newest first among equal titles', async () => {
      await insertVideo('b', 'UCaaa', 'B', { publishedAt: '2026-01-01T00:00:00Z' });
      await insertVideo('a-old', 'UCaaa', 'A', { publishedAt: '2026-01-01T00:00:00Z' });
      await insertVideo('a-new', 'UCaaa', 'A', { publishedAt: '2026-09-01T00:00:00Z' });

      expect(await ids('title', 'asc')).toEqual(['a-new', 'a-old', 'b']);
      expect(await ids('title', 'desc')).toEqual(['b', 'a-new', 'a-old']);
    });

    test('sorts the type by the order the types are defined in, an unknown type last both ways', async () => {
      await insertVideo('none', 'UCaaa', 'x', { type: null });
      await insertVideo('shorts', 'UCaaa', 'x', { type: 'shorts' });
      await insertVideo('video', 'UCaaa', 'x', { type: 'video' });
      await insertVideo('streaming', 'UCaaa', 'x', { type: 'streaming' });

      expect(await ids('type', 'asc')).toEqual(['video', 'streaming', 'shorts', 'none']);
      expect(await ids('type', 'desc')).toEqual(['shorts', 'streaming', 'video', 'none']);
    });

    test('sorts the availability by the order it is defined in', async () => {
      await insertVideo('gone', 'UCaaa', 'x', { availability: 'unavailable' });
      await insertVideo('open', 'UCaaa', 'x', { availability: 'public' });
      await insertVideo('members', 'UCaaa', 'x', { availability: 'membership' });

      expect(await ids('availability', 'asc')).toEqual(['open', 'members', 'gone']);
      expect(await ids('availability', 'desc')).toEqual(['gone', 'members', 'open']);
    });

    test('puts the overridden videos first ascending and last descending', async () => {
      await insertVideo('plain', 'UCaaa', 'x', { publishedAt: '2026-09-01T00:00:00Z' });
      await insertVideo('changed', 'UCaaa', 'x', { publishedAt: '2026-01-01T00:00:00Z' });
      await override('changed');

      expect(await ids('override', 'asc')).toEqual(['changed', 'plain']);
      expect(await ids('override', 'desc')).toEqual(['plain', 'changed']);
    });

    test('sorts ascending when only sort is given, and turns the default column when only dir is', async () => {
      await insertVideo('old', 'UCaaa', 'b', { publishedAt: '2026-01-01T00:00:00Z' });
      await insertVideo('new', 'UCaaa', 'a', { publishedAt: '2026-09-01T00:00:00Z' });

      expect(await ids('title', null)).toEqual(['new', 'old']);
      expect(await ids(null, 'asc')).toEqual(['old', 'new']);
      expect(await ids(null, null)).toEqual(['new', 'old']);
    });

    test('refuses a sort or a dir it does not allow with 400, a column name included', async () => {
      for (const [sort, dir] of [
        ['published_at', null],
        ['title; DROP TABLE video', null],
        ['title', 'up'],
        [null, 'ASC'],
      ] as const) {
        expect((await listVideos(env, null, null, null, sort, dir)).status).toEqual(400);
      }
    });
  });

  // D1's own LIKE/GLOB pattern length limit is 50 bytes, the same reason
  // footprints.ts's listEvents refuses a q this long.
  test('refuses a q whose escaped, wrapped pattern would exceed the D1 LIKE limit', async () => {
    const response = await listVideos(env, 'a'.repeat(49), null, null, null, null);

    expect(response.status).toEqual(400);
  });
});
