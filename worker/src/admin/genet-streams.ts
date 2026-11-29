import { queryInChunks } from '../lib/d1';
import type { Env } from '../lib/env';
import { changedElsewhereResponse, jsonResponse } from '../lib/json';
import { LOAD_FAILED, malformed, refusal, refuse, type Refusal } from '../lib/refusal';
import { isSchemaTimestamp } from '../lib/time';
import { heldToVersion, UNLOGGED_VERSION_STEP } from '../lib/edit-version';

/**
 * Reading, saving and deleting `genet_stream` (#141, #139): one stream, the
 * unit the admin site edits and publishes. Unlike `genet_tune` and
 * `genet_person`, `genet_stream` carries its own `status` - #141's design
 * gives it, and only it, a publish gate. A draft's save here logs no
 * `revision`; 「公開」, a published stream's 「保存」 and 「非公開に戻す」 go
 * through genet-publish.ts, which does.
 *
 * `video_id` is the caller's own primary key (the YouTube id, or TikTok's
 * numeric video id), not one this file assigns - unlike footprints_event and
 * genet_tune there is no `last_insert_rowid()` trick anywhere here, because
 * every child row already has the id it needs the moment the request body is
 * read.
 */

const PLATFORMS = ['youtube', 'tiktok'] as const;
const VIDEO_TYPES = ['live', 'video', 'short'] as const;
const SCENE_STYLES = ['play', 'sing', 'bgm', 'talk'] as const;

export interface StreamRow {
  video_id: string;
  platform: string;
  url: string | null;
  video_type: string;
  title: string;
  short_title: string | null;
  published_at: string;
  categories: string;
  keywords: string;
  status: string;
  memo: string | null;
  created_at: string;
  updated_at: string;
  edit_version: number;
}

export interface Scene {
  style: string;
  video_id: string;
  start_seconds: number | null;
}

export interface Performance {
  tune_id: number;
  description: string | null;
  scenes: Scene[];
}

export interface GenetStream {
  stream: StreamRow;
  performances: Performance[];
}

export function present(saved: GenetStream) {
  const { stream } = saved;

  return {
    videoId: stream.video_id,
    platform: stream.platform,
    url: stream.url,
    videoType: stream.video_type,
    title: stream.title,
    shortTitle: stream.short_title,
    publishedAt: stream.published_at,
    categories: JSON.parse(stream.categories) as string[],
    keywords: JSON.parse(stream.keywords) as string[],
    status: stream.status,
    memo: stream.memo,
    createdAt: stream.created_at,
    updatedAt: stream.updated_at,
    version: stream.edit_version,
    performances: saved.performances.map((p) => ({
      tuneId: p.tune_id,
      description: p.description,
      scenes: p.scenes.map((s) => ({ style: s.style, videoId: s.video_id, startSeconds: s.start_seconds })),
    })),
  };
}

/**
 * The shape #141's design gives one element of the public JSON's `streams`
 * array - `memo`, `status` and the timestamp columns left out, the same as
 * `publicShapeOf` in footprints.ts and genet-tunes.ts.
 */
export function publicShapeOf(saved: GenetStream) {
  const { stream } = saved;

  return {
    video_id: stream.video_id,
    platform: stream.platform,
    url: stream.url,
    video_type: stream.video_type,
    title: stream.title,
    short_title: stream.short_title,
    published_at: stream.published_at,
    categories: JSON.parse(stream.categories) as string[],
    keywords: JSON.parse(stream.keywords) as string[],
    performances: saved.performances.map((p) => ({
      tune_id: p.tune_id,
      description: p.description,
      scenes: p.scenes.map((s) => ({ style: s.style, video_id: s.video_id, start_seconds: s.start_seconds })),
    })),
  };
}

interface RawPerformanceRow {
  position: number;
  tune_id: number;
  description: string | null;
}

interface RawSceneRow {
  position: number;
  scene_position: number;
  style: string;
  scene_video_id: string;
  start_seconds: number | null;
}

/** `genet_stream`, its performances and each performance's scenes, all in display order. */
export async function readStream(env: Env, videoId: string): Promise<GenetStream | null> {
  const stream = await env.DB.prepare(
    `SELECT video_id, platform, url, video_type, title, short_title, published_at, categories, keywords,
            status, memo, created_at, updated_at, edit_version
       FROM genet_stream WHERE video_id = ?1`,
  )
    .bind(videoId)
    .first<StreamRow>();

  if (stream === null) return null;

  const [perfRows, sceneRows] = await Promise.all([
    env.DB.prepare('SELECT position, tune_id, description FROM genet_performance WHERE video_id = ?1 ORDER BY position')
      .bind(videoId)
      .all<RawPerformanceRow>(),
    env.DB.prepare(
      'SELECT position, scene_position, style, scene_video_id, start_seconds FROM genet_scene WHERE video_id = ?1 ORDER BY position, scene_position',
    )
      .bind(videoId)
      .all<RawSceneRow>(),
  ]);

  const scenesByPosition = new Map<number, Scene[]>();

  for (const row of sceneRows.results) {
    if (!scenesByPosition.has(row.position)) scenesByPosition.set(row.position, []);
    scenesByPosition
      .get(row.position)!
      .push({ style: row.style, video_id: row.scene_video_id, start_seconds: row.start_seconds });
  }

  return {
    stream,
    performances: perfRows.results.map((row) => ({
      tune_id: row.tune_id,
      description: row.description,
      scenes: scenesByPosition.get(row.position) ?? [],
    })),
  };
}

/** `readStream` for several video ids at once - listStreams and genet-publish.ts's pending/publish-now both want every stream at once rather than one query per id. */
export async function readStreams(env: Env, videoIds: readonly string[]): Promise<Map<string, GenetStream>> {
  const ids = [...new Set(videoIds)];

  if (ids.length === 0) return new Map();

  // The rows before their performances and scenes, not alongside them: a save landing in
  // between then leaves the `edit_version` read behind the performances and scenes read,
  // and a write sent with it is refused (#307) rather than taking the performances and scenes
  // for the ones that version saved.
  const streamRows = await queryInChunks(ids, async (chunk) => {
    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ');

    const { results } = await env.DB.prepare(
      `SELECT video_id, platform, url, video_type, title, short_title, published_at, categories, keywords,
                status, memo, created_at, updated_at, edit_version
           FROM genet_stream WHERE video_id IN (${placeholders})`,
    )
      .bind(...chunk)
      .all<StreamRow>();

    return results;
  });
  const [perfRows, sceneRows] = await Promise.all([
    queryInChunks(ids, async (chunk) => {
      const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ');

      const { results } = await env.DB.prepare(
        `SELECT video_id, position, tune_id, description FROM genet_performance WHERE video_id IN (${placeholders}) ORDER BY video_id, position`,
      )
        .bind(...chunk)
        .all<RawPerformanceRow & { video_id: string }>();

      return results;
    }),
    queryInChunks(ids, async (chunk) => {
      const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ');

      const { results } = await env.DB.prepare(
        `SELECT video_id, position, scene_position, style, scene_video_id, start_seconds
           FROM genet_scene WHERE video_id IN (${placeholders}) ORDER BY video_id, position, scene_position`,
      )
        .bind(...chunk)
        .all<RawSceneRow & { video_id: string }>();

      return results;
    }),
  ]);

  const scenesByStreamAndPosition = new Map<string, Map<number, Scene[]>>();

  for (const row of sceneRows) {
    if (!scenesByStreamAndPosition.has(row.video_id)) scenesByStreamAndPosition.set(row.video_id, new Map());

    const byPosition = scenesByStreamAndPosition.get(row.video_id)!;

    if (!byPosition.has(row.position)) byPosition.set(row.position, []);
    byPosition
      .get(row.position)!
      .push({ style: row.style, video_id: row.scene_video_id, start_seconds: row.start_seconds });
  }

  const perfsByStream = new Map<string, RawPerformanceRow[]>();

  for (const row of perfRows) {
    if (!perfsByStream.has(row.video_id)) perfsByStream.set(row.video_id, []);
    perfsByStream.get(row.video_id)!.push(row);
  }

  return new Map(
    streamRows.map((stream) => [
      stream.video_id,
      {
        stream,
        performances: (perfsByStream.get(stream.video_id) ?? []).map((row) => ({
          tune_id: row.tune_id,
          description: row.description,
          scenes: scenesByStreamAndPosition.get(stream.video_id)?.get(row.position) ?? [],
        })),
      },
    ]),
  );
}

/** GET /admin/api/genet/streams - optionally narrowed by status and by a substring of title. */
export async function listStreams(env: Env, status: string | null, q: string | null): Promise<Response> {
  if (status !== null && !isStatus(status)) {
    return refuse(400, refusal(LOAD_FAILED, 'status must be one of draft, published'));
  }

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (status !== null) {
    params.push(status);
    conditions.push(`status = ?${params.length}`);
  }

  if (q !== null) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    conditions.push(`title LIKE ?${params.length} ESCAPE '\\'`);
  }

  const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;

  const { results } = await env.DB.prepare(`SELECT video_id FROM genet_stream ${where} ORDER BY published_at DESC`)
    .bind(...params)
    .all<{ video_id: string }>();

  const byId = await readStreams(
    env,
    results.map((row) => row.video_id),
  );

  return jsonResponse({ streams: results.map((row) => present(byId.get(row.video_id)!)) });
}

/** The 404 for a stream that is not there - gone, or never was. */
export function noStreamResponse(videoId: string): Response {
  return refuse(404, refusal(NO_STREAM_TEXT, `no stream ${videoId}`));
}

/** What the screen says about a stream that is not there. */
export const NO_STREAM_TEXT = 'この配信が見つかりません';

/** GET /admin/api/genet/streams/:videoId. 404 when there is no such stream. */
export async function getStream(env: Env, videoId: string): Promise<Response> {
  const saved = await readStream(env, videoId);

  if (saved === null) return noStreamResponse(videoId);

  return jsonResponse({ stream: present(saved) });
}

function isStatus(value: unknown): value is 'draft' | 'published' {
  return value === 'draft' || value === 'published';
}

interface SceneFields {
  style: string;
  videoId: string;
  startSeconds: number | null;
}

interface PerformanceFields {
  tuneId: number;
  description: string | null;
  scenes: SceneFields[];
}

export interface StreamFields {
  platform: string;
  url: string | null;
  videoType: string;
  title: string;
  shortTitle: string | null;
  publishedAt: string;
  categories: string[];
  keywords: string[];
  memo: string | null;
  performances: PerformanceFields[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function readSceneFields(value: unknown): SceneFields | { error: Refusal } {
  if (typeof value !== 'object' || value === null) return { error: malformed('each scene must be an object') };

  const { style, videoId, startSeconds } = value as Record<string, unknown>;

  if (typeof style !== 'string') return { error: malformed('scene style must be a string') };
  if (typeof videoId !== 'string') return { error: malformed('scene videoId must be a string') };
  if (startSeconds !== undefined && startSeconds !== null && typeof startSeconds !== 'number') {
    return { error: malformed('scene startSeconds must be a number or null') };
  }

  return { style, videoId, startSeconds: (startSeconds as number | null) ?? null };
}

function readPerformanceFields(value: unknown): PerformanceFields | { error: Refusal } {
  if (typeof value !== 'object' || value === null) return { error: malformed('each performance must be an object') };

  const { tuneId, description, scenes } = value as Record<string, unknown>;

  if (typeof tuneId !== 'number') return { error: malformed('performance tuneId must be a number') };
  if (description !== undefined && description !== null && typeof description !== 'string') {
    return { error: malformed('performance description must be a string or null') };
  }

  const scenesValue = scenes ?? [];

  if (!Array.isArray(scenesValue)) return { error: malformed('performance scenes must be an array') };

  const readScenes: SceneFields[] = [];

  for (const s of scenesValue) {
    const read = readSceneFields(s);

    if ('error' in read) return read;

    readScenes.push(read);
  }

  return { tuneId, description: (description as string | null) ?? null, scenes: readScenes };
}

/** Reads the fields a POST or PUT body carries - the same full-replace shape `readTuneFields` gives `genet_tune`. `status` is never read here: creating always starts a stream in `draft`, and updating never moves it. */
function readStreamFields(body: Record<string, unknown>): StreamFields | { error: Refusal } {
  const categories = body.categories ?? [];
  const keywords = body.keywords ?? [];

  if (!isStringArray(categories)) return { error: malformed('categories must be an array of strings') };
  if (!isStringArray(keywords)) return { error: malformed('keywords must be an array of strings') };

  const performancesValue = body.performances ?? [];

  if (!Array.isArray(performancesValue)) return { error: malformed('performances must be an array') };

  const performances: PerformanceFields[] = [];

  for (const p of performancesValue) {
    const read = readPerformanceFields(p);

    if ('error' in read) return read;

    performances.push(read);
  }

  if (typeof body.platform !== 'string' && body.platform !== undefined)
    return { error: malformed('platform must be a string') };
  if (typeof body.videoType !== 'string') return { error: malformed('videoType must be a string') };
  if (typeof body.title !== 'string') return { error: malformed('title must be a string') };
  if (body.shortTitle !== undefined && body.shortTitle !== null && typeof body.shortTitle !== 'string') {
    return { error: malformed('shortTitle must be a string or null') };
  }
  if (typeof body.publishedAt !== 'string') return { error: malformed('publishedAt must be a string') };
  if (body.url !== undefined && body.url !== null && typeof body.url !== 'string') {
    return { error: malformed('url must be a string or null') };
  }
  if (body.memo !== undefined && body.memo !== null && typeof body.memo !== 'string') {
    return { error: malformed('memo must be a string or null') };
  }

  return {
    platform: (body.platform as string | undefined) ?? 'youtube',
    url: (body.url as string | null) ?? null,
    videoType: body.videoType,
    title: body.title,
    shortTitle: (body.shortTitle as string | null) ?? null,
    publishedAt: body.publishedAt,
    categories,
    keywords,
    memo: (body.memo as string | null) ?? null,
    performances,
  };
}

/**
 * The schema's own CHECKs, mirrored for a 400 with a reason. `videoId`'s
 * 11-character shape and every `tuneId`/scene existence check are not here -
 * #141's design (task 10's handoff) asks for those only when the stream is
 * published, the same as footprints_event defers its own `videoId` length
 * check to publishProblems.
 */
function streamFieldsProblem(fields: StreamFields): Refusal | null {
  if (!(PLATFORMS as readonly string[]).includes(fields.platform)) {
    return malformed(`platform must be one of ${PLATFORMS.join(', ')}`);
  }

  if ((fields.platform === 'youtube') !== (fields.url === null)) {
    return fields.platform === 'youtube'
      ? refusal('YouTube の配信には URL を書けません', 'url must be null when platform is youtube')
      : refusal('URL を書いてください', 'url is required when platform is not youtube');
  }

  if (fields.url !== null && !fields.url.startsWith('https://')) {
    return refusal('URL が https:// で始まっていません', 'url must start with https://');
  }

  if (!(VIDEO_TYPES as readonly string[]).includes(fields.videoType)) {
    return malformed(`videoType must be one of ${VIDEO_TYPES.join(', ')}`);
  }

  if (!isSchemaTimestamp(fields.publishedAt)) {
    return refusal('公開日時の形式が正しくありません', 'publishedAt must be YYYY-MM-DDTHH:MM:SSZ');
  }

  for (const [index, p] of fields.performances.entries()) {
    for (const [sceneIndex, s] of p.scenes.entries()) {
      if (!(SCENE_STYLES as readonly string[]).includes(s.style)) {
        return malformed(
          `performances[${index}].scenes[${sceneIndex}].style must be one of ${SCENE_STYLES.join(', ')}`,
        );
      }
      if (s.startSeconds !== null && s.startSeconds < 0) {
        // Counted from 1, as the publish refusals in genet-publish.ts count them.
        return refusal(
          `${index + 1} 曲目の場面 ${sceneIndex + 1} の秒は 0 以上にしてください`,
          `performances[${index}].scenes[${sceneIndex}].startSeconds must be 0 or more`,
        );
      }
    }
  }

  return null;
}

/** Every `tuneId` in `tuneIds` that `genet_tune` has no row for - the same shape as footprints.ts's `unknownChannelIds`, needed for the same reason: `genet_performance.tune_id`'s foreign key is enforced, so an unknown id would otherwise fail the whole batch with a raw constraint error instead of a 400. */
async function unknownTuneIds(env: Env, tuneIds: readonly number[]): Promise<number[]> {
  const ids = [...new Set(tuneIds)];

  if (ids.length === 0) return [];

  const rows = await queryInChunks(ids, async (chunk) => {
    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ');
    const { results } = await env.DB.prepare(`SELECT tune_id FROM genet_tune WHERE tune_id IN (${placeholders})`)
      .bind(...chunk)
      .all<{ tune_id: number }>();

    return results;
  });

  const known = new Set(rows.map((row) => row.tune_id));

  return ids.filter((id) => !known.has(id));
}

export async function validatedStreamFields(
  env: Env,
  body: Record<string, unknown>,
): Promise<StreamFields | { error: Response }> {
  const fields = readStreamFields(body);

  if ('error' in fields) return { error: refuse(400, fields.error) };

  const problem = streamFieldsProblem(fields);

  if (problem !== null) return { error: refuse(400, problem) };

  const unknown = await unknownTuneIds(
    env,
    fields.performances.map((p) => p.tuneId),
  );

  if (unknown.length > 0) {
    return {
      error: refuse(400, refusal('見つからない曲が含まれています', `unknown tuneIds: ${unknown.join(', ')}`)),
    };
  }

  return fields;
}

/**
 * `validatedStreamFields` for the saved fields of each of `saved` - what
 * まとめて公開 checks before publishing them (#321), as each stream's own
 * 「公開」 checks what it sends. The tunes of all of them are looked up at
 * once. The refusal is the sentence `validatedStreamFields` would answer.
 */
export async function validatedSavedStreamFields(
  env: Env,
  saved: readonly GenetStream[],
): Promise<Map<string, StreamFields | { error: Refusal }>> {
  const read = saved.map((row): [string, StreamFields | { error: Refusal }] => {
    const fields = readStreamFields(present(row));

    if ('error' in fields) return [row.stream.video_id, fields];

    const problem = streamFieldsProblem(fields);

    return [row.stream.video_id, problem === null ? fields : { error: problem }];
  });
  const unknown = new Set(
    await unknownTuneIds(
      env,
      read.flatMap(([, fields]) => ('error' in fields ? [] : fields.performances.map((p) => p.tuneId))),
    ),
  );

  return new Map(
    read.map(([videoId, fields]): [string, StreamFields | { error: Refusal }] => {
      if ('error' in fields) return [videoId, fields];

      const missing = [...new Set(fields.performances.map((p) => p.tuneId).filter((tuneId) => unknown.has(tuneId)))];

      if (missing.length === 0) return [videoId, fields];

      return [
        videoId,
        { error: refusal('見つからない曲が含まれています', `unknown tuneIds: ${missing.join(', ')}`) },
      ];
    }),
  );
}

/**
 * Performance and scene rows for a stream that already has its row. Inserted
 * only while that row is still there - and still as `SaveOptions` asks,
 * through `still`, which is no condition by default: a stream deleted between the caller's
 * read and its batch would otherwise fail the whole batch on the foreign
 * key, and a publish with it, after the public JSON was already written,
 * instead of letting the batch end with no revision logged (publishing.ts).
 * createStream's batch inserts the row first, so the check passes there.
 */
function childStatements(
  env: Env,
  videoId: string,
  fields: StreamFields,
  still: StillAsRead = [null, null, null, null],
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];

  fields.performances.forEach((p, index) => {
    const position = index + 1;

    statements.push(
      env.DB.prepare(
        `INSERT INTO genet_performance (video_id, position, tune_id, description)
         SELECT ?1, ?2, ?3, ?4
          WHERE EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND ${stillAsRead(5)})`,
      ).bind(videoId, position, p.tuneId, p.description, ...still),
    );

    p.scenes.forEach((s, sceneIndex) => {
      statements.push(
        env.DB.prepare(
          `INSERT INTO genet_scene (video_id, position, scene_position, style, scene_video_id, start_seconds)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6
            WHERE EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND ${stillAsRead(7)})`,
        ).bind(videoId, position, sceneIndex + 1, s.style, s.videoId, s.startSeconds, ...still),
      );
    });
  });

  return statements;
}

/**
 * POST /admin/api/genet/streams. Always creates in `draft`. 409 when
 * `videoId` is already taken.
 *
 * A stream deleted under the same `videoId` before is created at one past
 * the version it was deleted at (#317, migration 0019), not at 0: a screen
 * that read the deleted row holds a version no higher than that, and its
 * writes would otherwise land on this one.
 *
 * `videoId` comes from the body rather than the URL - unlike every PUT/DELETE
 * in this admin API, a POST that creates a `genet_stream` has no id in its
 * path to read one from, because the id is the caller's own choice (the
 * YouTube id, or TikTok's numeric video id) rather than something D1 assigns.
 */
export async function createStream(env: Env, body: Record<string, unknown>): Promise<Response> {
  if (typeof body.videoId !== 'string' || body.videoId === '') {
    return refuse(400, refusal('動画 ID を書いてください', 'videoId must be a non-empty string'));
  }

  const videoId = body.videoId;

  const existing = await env.DB.prepare('SELECT 1 FROM genet_stream WHERE video_id = ?1').bind(videoId).first();

  if (existing !== null)
    return refuse(409, refusal('この動画 ID の配信は既に存在します', `stream ${videoId} already exists`));

  const fields = await validatedStreamFields(env, body);

  if ('error' in fields) return fields.error;

  // The SELECT above and this INSERT are two round trips, not one batch, so a
  // concurrent createStream for the same videoId can pass that same check in
  // between: video_id is genet_stream's own primary key, so the later INSERT
  // fails on the constraint rather than silently succeeding. Caught here and
  // turned into the same 409 the check above already gives a slower caller,
  // rather than surfacing as an unhandled exception.
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO genet_stream
           (video_id, platform, url, video_type, title, short_title, published_at, categories, keywords, status, memo, created_via,
            edit_version)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft', ?10, 'admin',
                 COALESCE((SELECT edit_version + 1 FROM genet_stream_deleted_version WHERE video_id = ?1), 0))`,
      ).bind(
        videoId,
        fields.platform,
        fields.url,
        fields.videoType,
        fields.title,
        fields.shortTitle,
        fields.publishedAt,
        JSON.stringify(fields.categories),
        JSON.stringify(fields.keywords),
        fields.memo,
      ),
      ...childStatements(env, videoId, fields),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      return refuse(409, refusal('この動画 ID の配信は既に存在します', `stream ${videoId} already exists`));
    }

    throw error;
  }

  const saved = await readStream(env, videoId);

  return jsonResponse({ stream: present(saved!) }, { status: 201 });
}

/**
 * What `saveStatements` sets and expects, as subscriber-milestones.ts's
 * `SaveOptions` is for a milestone: the `status` to give the stream, and
 * what it must still be for anything to be written - the performances and
 * scenes it deletes and inserts again as much as its own row. Every
 * condition is checked against the row as it was before the batch: the
 * child statements run before the row's own, so a status the row is given
 * cannot answer them.
 *
 * - `whileStatus`: a save that read the stream as a draft passes `'draft'`,
 *   so a publish that landed in between is not written over with no revision
 * - `whileRevision`: the stream's newest revision, 0 for none, as the caller
 *   saw it before reading the row. A save that lands late - after its public
 *   JSON could not be written - then writes nothing over a publish or
 *   withdrawal recorded in between, even one that left the status as it was
 * - `whileVersion`: the `edit_version` the screen read the stream at (#307),
 *   as footprints.ts's `SaveOptions` has it
 * - `whileTunes`: the `edit_version` each tune the stream performs was read
 *   at, by tune id (#303). A publish puts those tunes in the public JSON as
 *   they were read, so it writes nothing once one of them was saved since -
 *   a save that logged no revision would otherwise be left out of the JSON
 */
export interface SaveOptions {
  status?: StreamStatus;
  whileStatus?: StreamStatus;
  whileRevision?: number;
  whileVersion?: number;
  whileTunes?: ReadonlyMap<number, number>;
  /** A published row's save that logs no revision: adds lib/edit-version.ts's `UNLOGGED_VERSION_STEP` to `edit_version`. */
  unlogged?: boolean;
}

/** `SaveOptions`' conditions as `stillAsRead` binds them: status, revision, version and tunes (as a JSON object), each null for none. */
type StillAsRead = readonly [string | null, number | null, number | null, string | null];

function stillAsReadValues(options: SaveOptions): StillAsRead {
  return [
    options.whileStatus ?? null,
    options.whileRevision ?? null,
    options.whileVersion ?? null,
    options.whileTunes === undefined ? null : JSON.stringify(Object.fromEntries(options.whileTunes)),
  ];
}

export type StreamStatus = 'draft' | 'published';

/**
 * The condition, in `saveStatements`' statements over a `genet_stream` row,
 * that the row is still as `SaveOptions` asks, read from the `StillAsRead`
 * bound from `?first` on.
 */
function stillAsRead(first: number): string {
  const [status, revision, version, tunes] = [`?${first}`, `?${first + 1}`, `?${first + 2}`, `?${first + 3}`];

  return `(${status} IS NULL OR genet_stream.status = ${status})
          AND (${revision} IS NULL
               OR (SELECT COALESCE(MAX(revision_id), 0) FROM revision
                    WHERE entity = 'genet_stream' AND entity_key = genet_stream.video_id) = ${revision})
          AND (${version} IS NULL OR genet_stream.edit_version = ${version})
          AND (${tunes} IS NULL
               OR NOT EXISTS (SELECT 1 FROM json_each(${tunes}) t
                               WHERE NOT EXISTS (SELECT 1 FROM genet_tune
                                                  WHERE genet_tune.tune_id = CAST(t.key AS INTEGER)
                                                    AND genet_tune.edit_version = t.value)))`;
}

/** The newest revision of stream `videoId`, or 0 when it has none: `SaveOptions.whileRevision`. */
export async function newestRevisionOf(env: Env, videoId: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(MAX(revision_id), 0) AS revision_id FROM revision
      WHERE entity = 'genet_stream' AND entity_key = ?1`,
  )
    .bind(videoId)
    .first<{ revision_id: number }>();

  return row!.revision_id;
}

/**
 * The statements that save `fields` over stream `videoId`, replacing its
 * performances and scenes, the row's own last (see `SaveOptions`).
 * genet-publish.ts saves and publishes with these in one batch.
 */
export function saveStatements(
  env: Env,
  videoId: string,
  fields: StreamFields,
  options: SaveOptions = {},
): D1PreparedStatement[] {
  const still = stillAsReadValues(options);

  return [
    env.DB.prepare(
      `DELETE FROM genet_scene
        WHERE video_id = ?1
          AND EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND ${stillAsRead(2)})`,
    ).bind(videoId, ...still),
    env.DB.prepare(
      `DELETE FROM genet_performance
        WHERE video_id = ?1
          AND EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND ${stillAsRead(2)})`,
    ).bind(videoId, ...still),
    ...childStatements(env, videoId, fields, still),
    env.DB.prepare(
      `UPDATE genet_stream
          SET platform = ?1, url = ?2, video_type = ?3, title = ?4, short_title = ?5, published_at = ?6,
              categories = ?7, keywords = ?8, memo = ?9, status = COALESCE(?10, status),
              edit_version = edit_version + ${options.unlogged === true ? UNLOGGED_VERSION_STEP : 1}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE video_id = ?11 AND ${stillAsRead(12)}`,
    ).bind(
      fields.platform,
      fields.url,
      fields.videoType,
      fields.title,
      fields.shortTitle,
      fields.publishedAt,
      JSON.stringify(fields.categories),
      JSON.stringify(fields.keywords),
      fields.memo,
      options.status ?? null,
      videoId,
      ...still,
    ),
  ];
}

/**
 * Whether `saveStatements`' batch - those statements alone - wrote the row:
 * false when it was gone, or no longer as `SaveOptions` asked.
 */
export function savedRow(results: readonly D1Result[]): boolean {
  return results[results.length - 1]!.meta.changes > 0;
}

/** The answer when a save that read the stream as a draft found it published by then. */
export function noLongerDraftResponse(videoId: string): Response {
  return changedElsewhereResponse(`stream ${videoId} is no longer a draft`);
}

/** The answer when a draft's save found it saved by another screen since the version it was read at (#307). */
export function savedElsewhereResponse(videoId: string): Response {
  return changedElsewhereResponse(`stream ${videoId} was saved by another screen meanwhile`);
}

/** `saved` as it reads once `fields` are saved over it with `status`, without reading it back. */
export function withFields(saved: GenetStream, fields: StreamFields, status: 'draft' | 'published'): GenetStream {
  return {
    stream: {
      ...saved.stream,
      platform: fields.platform,
      url: fields.url,
      video_type: fields.videoType,
      title: fields.title,
      short_title: fields.shortTitle,
      published_at: fields.publishedAt,
      categories: JSON.stringify(fields.categories),
      keywords: JSON.stringify(fields.keywords),
      status,
      memo: fields.memo,
    },
    performances: fields.performances.map((p) => ({
      tune_id: p.tuneId,
      description: p.description,
      scenes: p.scenes.map((s) => ({ style: s.style, video_id: s.videoId, start_seconds: s.startSeconds })),
    })),
  };
}

/**
 * Saves `body` over a draft stream, and leaves its `status` as it is. A
 * published stream's save reaches the public JSON, and goes through
 * genet-publish.ts's `saveStream` instead. 409, and nothing written, when
 * the stream was published between the read and the write.
 */
export async function updateStream(env: Env, videoId: string, body: Record<string, unknown>): Promise<Response> {
  const existing = await readStream(env, videoId);

  if (existing === null) return noStreamResponse(videoId);

  const held = heldToVersion(body, existing.stream.edit_version, `stream ${videoId}`);

  if ('error' in held) return held.error;

  const fields = await validatedStreamFields(env, body);

  if ('error' in fields) return fields.error;

  if (existing.stream.status !== 'draft') return noLongerDraftResponse(videoId);

  const results = await env.DB.batch(saveStatements(env, videoId, fields, { whileStatus: 'draft', ...held }));
  const saved = await readStream(env, videoId);

  // Deleted between the read and the batch, whose writes then found no row.
  if (saved === null) return noStreamResponse(videoId);

  if (!savedRow(results)) {
    return saved.stream.status === 'draft' ? savedElsewhereResponse(videoId) : noLongerDraftResponse(videoId);
  }

  return jsonResponse({ stream: present(saved) });
}

/**
 * DELETE /admin/api/genet/streams/:videoId. 404 when there is no such
 * stream, 409 when it is `published` - the same reasoning as
 * footprints.ts's deleteEvent: the public JSON is built from `revision`, not
 * the working row, so withdrawing first is what makes a delete safe. 409
 * too for a stream saved since the version `body` names (#309), as
 * footprints.ts's deleteEvent is.
 */
export async function deleteStream(env: Env, videoId: string, body: Record<string, unknown> = {}): Promise<Response> {
  const existing = await readStream(env, videoId);

  if (existing === null) return noStreamResponse(videoId);

  if (existing.stream.status === 'published') {
    return changedElsewhereResponse('withdraw this stream before deleting it', 'remove');
  }

  // After the checks that say why a delete can never go through, which a
  // screen holding an old version would otherwise hear as a save elsewhere.
  const held = heldToVersion(body, existing.stream.edit_version, `stream ${videoId}`, 'remove');

  if ('error' in held) return held.error;

  // The check above and this batch are two round trips, not one, so a
  // concurrent publishStream can land in between and this would otherwise
  // delete a stream that is published by the time the batch actually runs -
  // genet_stream has no ON DELETE CASCADE, so each DELETE needs its own
  // guard, not just the parent row's. Every statement re-checks the current
  // status itself rather than trusting `existing`, the same way a revision
  // INSERT is gated on the row EXISTS finds at batch time. One that deleted
  // nothing found the stream published, saved since the version the screen
  // read (#309), or already gone. The version it is deleted at is kept for
  // createStream (#317), from the same row the last statement deletes, and
  // never lowers the one kept before: a row created with SQL alone starts
  // at 0 whatever was kept.
  const results = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM genet_scene
        WHERE video_id = ?1
          AND EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND status <> 'published' AND edit_version = ?2)`,
    ).bind(videoId, held.whileVersion),
    env.DB.prepare(
      `DELETE FROM genet_performance
        WHERE video_id = ?1
          AND EXISTS (SELECT 1 FROM genet_stream WHERE video_id = ?1 AND status <> 'published' AND edit_version = ?2)`,
    ).bind(videoId, held.whileVersion),
    env.DB.prepare(
      `INSERT INTO genet_stream_deleted_version (video_id, edit_version)
       SELECT video_id, edit_version FROM genet_stream WHERE video_id = ?1 AND status <> 'published' AND edit_version = ?2
           ON CONFLICT (video_id) DO UPDATE SET edit_version = MAX(genet_stream_deleted_version.edit_version, excluded.edit_version)`,
    ).bind(videoId, held.whileVersion),
    env.DB.prepare(`DELETE FROM genet_stream WHERE video_id = ?1 AND status <> 'published' AND edit_version = ?2`).bind(
      videoId,
      held.whileVersion,
    ),
  ]);

  if (results[results.length - 1]!.meta.changes === 0) {
    const now = await readStream(env, videoId);

    if (now === null) return noStreamResponse(videoId);

    if (now.stream.status === 'published') {
      return changedElsewhereResponse('withdraw this stream before deleting it', 'remove');
    }

    return changedElsewhereResponse(`stream ${videoId} was saved by another screen meanwhile`, 'remove');
  }

  return jsonResponse({});
}
