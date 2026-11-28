import { env } from 'cloudflare:test';

import { createStream, deleteStream, getStream, listStreams, updateStream } from '../src/admin/genet-streams';
import { clearEverything } from './reset-db';

beforeEach(clearEverything);

async function insertTune(title = '曲'): Promise<number> {
  const inserted = await env.DB.prepare('INSERT INTO genet_tune (title) VALUES (?1)').bind(title).run();

  return inserted.meta.last_row_id;
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    videoId: 'abcdefghijk',
    videoType: 'live',
    title: '配信題',
    shortTitle: null,
    publishedAt: '2026-01-01T00:00:00Z',
    categories: [],
    keywords: [],
    memo: null,
    performances: [],
    ...overrides,
  };
}

/** The version `deleteStream` kept for `videoId` (#317), or null for none. */
async function deletedVersionOf(videoId: string): Promise<number | null> {
  const row = await env.DB.prepare('SELECT edit_version FROM genet_stream_deleted_version WHERE video_id = ?1')
    .bind(videoId)
    .first<{ edit_version: number }>();

  return row?.edit_version ?? null;
}

async function createValidStream(overrides: Record<string, unknown> = {}): Promise<string> {
  const response = await createStream(env, validBody(overrides));
  const body = (await response.json()) as { stream: { videoId: string } };

  return body.stream.videoId;
}

describe('listStreams', () => {
  test('is empty with no rows', async () => {
    expect(await (await listStreams(env, null, null)).json()).toEqual({ streams: [] });
  });

  test('narrows by status and by a substring of title', async () => {
    await createValidStream({ videoId: 'aaaaaaaaaaa', title: '歌枠' });
    await createValidStream({ videoId: 'bbbbbbbbbbb', title: '演奏配信' });

    const response = await listStreams(env, 'draft', '歌');
    const body = (await response.json()) as { streams: { videoId: string }[] };

    expect(body.streams.map((s) => s.videoId)).toEqual(['aaaaaaaaaaa']);
  });

  test('refuses an unknown status', async () => {
    expect((await listStreams(env, 'nope', null)).status).toEqual(400);
  });

  test('orders by publishedAt descending', async () => {
    await createValidStream({ videoId: 'aaaaaaaaaaa', publishedAt: '2026-01-01T00:00:00Z' });
    await createValidStream({ videoId: 'bbbbbbbbbbb', publishedAt: '2026-03-01T00:00:00Z' });

    const response = await listStreams(env, null, null);
    const body = (await response.json()) as { streams: { videoId: string }[] };

    expect(body.streams.map((s) => s.videoId)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa']);
  });

  // D1 refuses a statement bound to more than 100 parameters - readStreams
  // builds `IN (?1, ...)` from every listed id at once, so this stays green
  // only because it chunks (worker/src/lib/d1.ts).
  test('lists more streams than one D1 statement can bind', async () => {
    const count = 150;

    for (let i = 0; i < count; i++) {
      await createValidStream({ videoId: `lst${String(i).padStart(8, '0')}` });
    }

    const body = (await listStreams(env, null, null).then((r) => r.json())) as { streams: unknown[] };

    expect(body.streams).toHaveLength(count);
  }, 20000);
});

describe('createStream', () => {
  test('creates a stream in draft', async () => {
    const response = await createStream(env, validBody());

    expect(response.status).toEqual(201);

    const body = (await response.json()) as { stream: { status: string; platform: string; url: string | null } };

    expect(body.stream.status).toEqual('draft');
    expect(body.stream.platform).toEqual('youtube');
    expect(body.stream.url).toBeNull();
  });

  test('refuses a missing videoId', async () => {
    const body = validBody();

    delete (body as Record<string, unknown>).videoId;

    expect((await createStream(env, body)).status).toEqual(400);
  });

  test('refuses a videoId that already exists', async () => {
    await createValidStream();

    const response = await createStream(env, validBody());

    expect(response.status).toEqual(409);
  });

  // The SELECT check and the INSERT are two round trips, not one batch, so a
  // concurrent create can pass the same check in between. Rigs env.DB.prepare
  // to insert the same videoId right after that one SELECT resolves, the same
  // moment a real race would land in - genet_stream.video_id's own primary
  // key is what actually stops the second row, not the check.
  test('refuses a videoId created concurrently, between the check and the insert', async () => {
    const realPrepare = env.DB.prepare.bind(env.DB);

    const riggedDB = {
      batch: env.DB.batch.bind(env.DB),
      prepare: (sql: string) => {
        const stmt = realPrepare(sql);

        if (!sql.startsWith('SELECT 1 FROM genet_stream WHERE video_id')) return stmt;

        return {
          bind: (...args: unknown[]) => {
            const bound = stmt.bind(...args);

            return {
              first: async <T = unknown>() => {
                const result = await bound.first<T>();

                await createValidStream();

                return result;
              },
              all: bound.all.bind(bound),
              run: bound.run.bind(bound),
              raw: bound.raw.bind(bound),
            };
          },
        };
      },
    };

    const response = await createStream({ ...env, DB: riggedDB } as typeof env, validBody());

    expect(response.status).toEqual(409);
  });

  test('refuses platform youtube with a non-null url', async () => {
    const response = await createStream(env, validBody({ url: 'https://example.com' }));

    expect(response.status).toEqual(400);
  });

  test('accepts platform tiktok with a url', async () => {
    const response = await createStream(
      env,
      validBody({ platform: 'tiktok', url: 'https://www.tiktok.com/@x/video/1' }),
    );

    expect(response.status).toEqual(201);
  });

  test('refuses platform tiktok with a null url', async () => {
    const response = await createStream(env, validBody({ platform: 'tiktok' }));

    expect(response.status).toEqual(400);
  });

  test('refuses an invalid publishedAt', async () => {
    const response = await createStream(env, validBody({ publishedAt: '2026/01/01 00:00' }));

    expect(response.status).toEqual(400);
  });

  // genet_performance.tune_id's foreign key is enforced, so without this
  // check a performance naming a tuneId that does not exist would fail the
  // whole batch with a raw constraint error instead of a 400.
  test('refuses a performance naming a tuneId that does not exist', async () => {
    const response = await createStream(
      env,
      validBody({ performances: [{ tuneId: 999, description: null, scenes: [] }] }),
    );

    expect(response.status).toEqual(400);
  });

  test('creates performances and scenes, in position order', async () => {
    const tuneId = await insertTune();

    const response = await createStream(
      env,
      validBody({
        performances: [
          {
            tuneId,
            description: '演奏として',
            scenes: [{ style: 'play', videoId: 'abcdefghijk', startSeconds: 100 }],
          },
        ],
      }),
    );

    expect(response.status).toEqual(201);

    const body = (await response.json()) as {
      stream: {
        performances: { tuneId: number; scenes: { style: string; videoId: string; startSeconds: number | null }[] }[];
      };
    };

    expect(body.stream.performances).toEqual([
      { tuneId, description: '演奏として', scenes: [{ style: 'play', videoId: 'abcdefghijk', startSeconds: 100 }] },
    ]);
  });

  test('refuses an unknown scene style', async () => {
    const tuneId = await insertTune();

    const response = await createStream(
      env,
      validBody({
        performances: [{ tuneId, description: null, scenes: [{ style: 'dance', videoId: 'x', startSeconds: null }] }],
      }),
    );

    expect(response.status).toEqual(400);
  });
});

describe('getStream', () => {
  test('answers 404 for a stream that does not exist', async () => {
    expect((await getStream(env, 'nope')).status).toEqual(404);
  });

  test('answers the saved stream', async () => {
    const videoId = await createValidStream();

    expect((await getStream(env, videoId)).status).toEqual(200);
  });
});

describe('updateStream', () => {
  test('answers 404 for a stream that does not exist', async () => {
    expect((await updateStream(env, 'nope', validBody())).status).toEqual(404);
  });

  test('replaces performances and scenes, and leaves status untouched', async () => {
    const tuneId = await insertTune();
    const videoId = await createValidStream({
      performances: [{ tuneId, description: null, scenes: [] }],
    });

    const response = await updateStream(
      env,
      videoId,
      validBody({ title: '新しい題', status: 'published', performances: [] }),
    );

    expect(response.status).toEqual(200);

    const body = (await response.json()) as { stream: { title: string; status: string; performances: unknown[] } };

    expect(body.stream.title).toEqual('新しい題');
    expect(body.stream.status).toEqual('draft');
    expect(body.stream.performances).toEqual([]);

    const { results } = await env.DB.prepare('SELECT 1 FROM genet_performance WHERE video_id = ?1').bind(videoId).all();

    expect(results).toEqual([]);
  });

  // A published stream's save reaches the public JSON, and that is
  // genet-publish.ts's saveStream: this one answers 409 and writes nothing.
  test('answers 409 for a published stream, and leaves it and its performances as they were', async () => {
    const tuneId = await insertTune();
    const videoId = await createValidStream({
      performances: [{ tuneId, description: null, scenes: [] }],
    });

    await env.DB.prepare(`UPDATE genet_stream SET status = 'published' WHERE video_id = ?1`).bind(videoId).run();

    const response = await updateStream(env, videoId, validBody({ title: '新しい題', performances: [] }));

    expect(response.status).toEqual(409);

    const { results } = await env.DB.prepare('SELECT 1 FROM genet_performance WHERE video_id = ?1').bind(videoId).all();

    expect(results).toHaveLength(1);
  });
});

describe('deleteStream', () => {
  test('answers 404 for a stream that does not exist', async () => {
    expect((await deleteStream(env, 'nope')).status).toEqual(404);
  });

  test('deletes the stream and its performances/scenes', async () => {
    const tuneId = await insertTune();
    const videoId = await createValidStream({
      performances: [
        { tuneId, description: null, scenes: [{ style: 'play', videoId: 'abcdefghijk', startSeconds: 0 }] },
      ],
    });

    const response = await deleteStream(env, videoId);

    expect(response.status).toEqual(200);
    expect(await env.DB.prepare('SELECT 1 FROM genet_stream WHERE video_id = ?1').bind(videoId).first()).toBeNull();
    expect(
      await env.DB.prepare('SELECT 1 FROM genet_performance WHERE video_id = ?1').bind(videoId).first(),
    ).toBeNull();
    expect(await env.DB.prepare('SELECT 1 FROM genet_scene WHERE video_id = ?1').bind(videoId).first()).toBeNull();
  });

  // #317: createStream counts on from what this keeps.
  test('keeps the version it deleted the stream at, the latest one for a video ID deleted again', async () => {
    const videoId = await createValidStream();

    await env.DB.prepare('UPDATE genet_stream SET edit_version = 4 WHERE video_id = ?1').bind(videoId).run();

    expect((await deleteStream(env, videoId)).status).toEqual(200);
    expect(await deletedVersionOf(videoId)).toEqual(4);

    await createValidStream();

    expect((await deleteStream(env, videoId)).status).toEqual(200);
    expect(await deletedVersionOf(videoId)).toEqual(5);
  });

  test('does not lower the version kept before, for a stream created again with SQL alone', async () => {
    const videoId = await createValidStream();

    await env.DB.prepare('UPDATE genet_stream SET edit_version = 5 WHERE video_id = ?1').bind(videoId).run();
    await deleteStream(env, videoId);
    await env.DB.prepare(
      `INSERT INTO genet_stream (video_id, video_type, title, published_at) VALUES (?1, 'live', 't', '2026-01-01T00:00:00Z')`,
    )
      .bind(videoId)
      .run();

    expect((await deleteStream(env, videoId)).status).toEqual(200);
    expect(await deletedVersionOf(videoId)).toEqual(5);
  });

  // The readStream check and this function's own batch are two round trips,
  // so a concurrent publishStream can land in between - rigs
  // env.DB.prepare to publish the stream right after that read resolves,
  // the same moment a real race would land in. Without each DELETE
  // re-checking status for itself, this would delete a stream that is
  // published by the time the batch actually runs.
  test('leaves the stream in place when it is published concurrently, between the check and the delete', async () => {
    const tuneId = await insertTune();
    const videoId = await createValidStream({
      performances: [
        { tuneId, description: null, scenes: [{ style: 'play', videoId: 'abcdefghijk', startSeconds: 0 }] },
      ],
    });
    const realPrepare = env.DB.prepare.bind(env.DB);

    const riggedDB = {
      batch: env.DB.batch.bind(env.DB),
      prepare: (sql: string) => {
        const stmt = realPrepare(sql);

        if (!sql.startsWith('SELECT video_id, platform, url, video_type, title, short_title, published_at')) {
          return stmt;
        }

        return {
          bind: (...args: unknown[]) => {
            const bound = stmt.bind(...args);

            return {
              first: async <T = unknown>() => {
                const result = await bound.first<T>();

                await env.DB.prepare(`UPDATE genet_stream SET status = 'published' WHERE video_id = ?1`)
                  .bind(videoId)
                  .run();

                return result;
              },
              all: bound.all.bind(bound),
              run: bound.run.bind(bound),
              raw: bound.raw.bind(bound),
            };
          },
        };
      },
    };

    const response = await deleteStream({ ...env, DB: riggedDB } as typeof env, videoId);

    // Not 200: the screen would take the stream for deleted (#299).
    expect(response.status).toEqual(409);
    expect(await env.DB.prepare('SELECT status FROM genet_stream WHERE video_id = ?1').bind(videoId).first()).toEqual({
      status: 'published',
    });
    expect(
      await env.DB.prepare('SELECT 1 FROM genet_performance WHERE video_id = ?1').bind(videoId).first(),
    ).not.toBeNull();
    expect(await env.DB.prepare('SELECT 1 FROM genet_scene WHERE video_id = ?1').bind(videoId).first()).not.toBeNull();
    expect(await deletedVersionOf(videoId)).toBeNull();
  });

  test('refuses with 409 when the stream is published', async () => {
    const videoId = await createValidStream();

    await env.DB.prepare(`UPDATE genet_stream SET status = 'published' WHERE video_id = ?1`).bind(videoId).run();

    const response = await deleteStream(env, videoId);

    expect(response.status).toEqual(409);

    expect(await env.DB.prepare('SELECT 1 FROM genet_stream WHERE video_id = ?1').bind(videoId).first()).not.toBeNull();
    expect(await deletedVersionOf(videoId)).toBeNull();
  });
});

// #291: `error` is the sentence the screen shows; `detail` is the English it
// marks the field by.
describe('what a refused save says', () => {
  test.each([
    [{ videoId: '' }, '動画 ID を書いてください', 'videoId must be a non-empty string'],
    [{ platform: 'tiktok', url: null }, 'URL を書いてください', 'url is required when platform is not youtube'],
    [
      { url: 'https://example.com/v' },
      'YouTube の配信には URL を書けません',
      'url must be null when platform is youtube',
    ],
    [
      { platform: 'tiktok', url: 'http://example.com/v' },
      'URL が https:// で始まっていません',
      'url must start with https://',
    ],
    [{ publishedAt: '2026-01-01' }, '公開日時の形式が正しくありません', 'publishedAt must be YYYY-MM-DDTHH:MM:SSZ'],
    [{ title: 3 }, '保存に失敗しました', 'title must be a string'],
  ])('%o', async (overrides, error, detail) => {
    const response = await createStream(env, validBody(overrides));

    expect(response.status).toEqual(400);
    expect(await response.json()).toEqual({ error, detail });
  });

  test('counts the performance and the scene from 1', async () => {
    const tuneId = await insertTune();
    const scene = { style: 'play', videoId: 'abcdefghijk', startSeconds: 0 };
    const performances = [
      { tuneId, scenes: [scene] },
      { tuneId, scenes: [scene, { ...scene, startSeconds: -1 }] },
    ];

    const response = await createStream(env, validBody({ performances }));

    expect(await response.json()).toEqual({
      error: '2 曲目の場面 2 の秒は 0 以上にしてください',
      detail: 'performances[1].scenes[1].startSeconds must be 0 or more',
    });
  });

  test('says a tune is gone', async () => {
    const response = await createStream(env, validBody({ performances: [{ tuneId: 999, scenes: [] }] }));

    expect(await response.json()).toEqual({ error: '見つからない曲が含まれています', detail: 'unknown tuneIds: 999' });
  });

  test('says the video ID is taken', async () => {
    await createValidStream();

    expect(await (await createStream(env, validBody())).json()).toEqual({
      error: 'この動画 ID の配信は既に存在します',
      detail: 'stream abcdefghijk already exists',
    });
  });

  test('says the stream is gone', async () => {
    expect(await (await getStream(env, 'nopenopenop')).json()).toEqual({
      error: 'この配信が見つかりません',
      detail: 'no stream nopenopenop',
    });
  });
});
