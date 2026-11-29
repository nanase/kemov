import type { Env } from '../lib/env';
import { changedElsewhereResponse, jsonResponse } from '../lib/json';
import { refusal, refuse } from '../lib/refusal';
import { readSourceWhitelist, sourcesEnough } from '../lib/source-whitelist';
import { formatTimestamp } from '../lib/time';
import { heldToVersion, writtenAt, type HeldToVersion } from '../lib/edit-version';
import type { BulkPublishAnswer } from '../../../src/admin/lib/bulk-publish-answer';
import { bulkResponse, isPositiveId, publishInBulk, readBulkIds, type BulkStep } from './bulk-publish';
import {
  newestRevisionOf,
  NO_EVENT_TEXT,
  noEventResponse,
  present,
  publicShapeOf,
  readEvent,
  readEvents,
  savedRow,
  saveStatements,
  updateEvent,
  validatedFields,
  validatedSavedFields,
  withFields,
  type EventFields,
  type EventStatus,
  type FootprintsEvent,
} from './footprints';
import {
  latestRevisions,
  liveBodies,
  isBehind,
  newestRevisionsOf,
  publishChange,
  republish,
  type LatestRevisionRow,
  type PublishOutcome,
  type PublishTarget,
  type RevisionChange,
} from './publishing';
import { republishMilestonesForEvents } from './subscriber-milestones-publish';

/**
 * Publishing `footprints_event` (#141, #281): the validation that lets a row
 * become part of the public JSON, and the three requests that change what the
 * public timeline shows - 「公開」 on a draft, 「保存」 on a published row and
 * 「非公開に戻す」. Each of them writes `footprints/events.json` itself,
 * through publishing.ts's `publishChange`, and then
 * `subscribers/milestones.json` when it names the event (#283's 6-6).
 * footprints.ts is everything else: reading, saving a draft and deleting an
 * event, without ever touching a `revision` row.
 */

const VIDEO_ID_LENGTH = 11;

const OBJECT_KEY = 'footprints/events.json';

/** What the screen says when the public JSON could not be written; which step failed, and why, stays in `detail`. */
const NOT_WRITTEN_TEXT = '本番の年表への反映に失敗しました';

/**
 * One way an event falls short of publishing: the field of the form it is
 * about, and the sentence the edit panel lists under 「公開できません」 as it
 * stands (#277's decision 1d) - the screen does not check these again.
 */
export interface PublishProblem {
  field: 'title' | 'leadChannelIds' | 'videoId';
  message: string;
}

/**
 * Every way `saved` falls short of what `publish` requires, collected
 * rather than stopped at the first one - #141's design asks for every
 * failing condition back in one answer, not a round trip per fix.
 *
 * `date_precision`, `start_date`, `starts_at`, `end_date`, `kind` and every
 * `channelIds` entry are not checked here: saving a draft already refuses
 * any of them that is wrong, so nothing that can be saved fails them. What
 * is left is what only publishing asks for.
 *
 * Sources are not among them (#277's decision 2): an event short of them is
 * published all the same, and the timeline says 「出典の確認待ち」 on it.
 */
function publishProblems(saved: FootprintsEvent): PublishProblem[] {
  const { event } = saved;
  const problems: PublishProblem[] = [];

  if (event.title === '') problems.push({ field: 'title', message: 'タイトルを書いてください。' });

  // The upcoming list counts days and years from a debut for its leads
  // alone. A debut with none would count for nobody, and saying so here is
  // what keeps that from passing unnoticed.
  if (event.kind === 'debut' && saved.leadChannelIds.length === 0) {
    problems.push({ field: 'leadChannelIds', message: 'デビューの出来事は、主役を 1 人以上選んでください。' });
  }

  if (event.video_id !== null && event.video_id.length !== VIDEO_ID_LENGTH) {
    problems.push({
      field: 'videoId',
      message: `動画 ID は ${VIDEO_ID_LENGTH} 文字です。いまは ${event.video_id.length} 文字です。`,
    });
  }

  return problems;
}

/**
 * A `publish` revision's body in the shape `publicShapeOf` gives one now.
 *
 * `lead_channel_ids` came after the first publishes (migration 0011), and a
 * revision is never rewritten, so a body from before it has no such key. It
 * read as no lead then and still does: an event published before that has
 * not been republished since.
 */
function currentShape(parsed: Record<string, unknown>): Record<string, unknown> {
  if ('lead_channel_ids' in parsed) return parsed;

  // Rebuilt rather than assigned, so the key lands where publicShapeOf puts
  // it: pendingFootprints compares the two as JSON text.
  return Object.fromEntries(
    Object.entries(parsed).flatMap(([key, value]) =>
      key === 'channel_ids'
        ? [
            [key, value],
            ['lead_channel_ids', []],
          ]
        : [[key, value]],
    ),
  );
}

/**
 * `body` with `source_pending` judged again by `whitelist` (#282). A body
 * says how its sources were judged when it was published, and the public
 * JSON says how they are judged now: a whitelist changed since, or a mark
 * set by hand before the judgement replaced it, is not carried over.
 */
function judgedAgain(body: Record<string, unknown>, whitelist: readonly string[]): Record<string, unknown> {
  const sources = (body.sources ?? []) as { url: string }[];

  return {
    ...body,
    source_pending: !sourcesEnough(
      sources.map((source) => source.url),
      whitelist,
    ),
  };
}

/** `footprints/events.json`'s events for `bodies`: every event on the timeline, by date and then by id. */
function footprintsEvents(bodies: readonly Record<string, unknown>[], whitelist: readonly string[]) {
  const events = bodies.map(
    (body) => judgedAgain(currentShape(body), whitelist) as { event_id: number; start_date: string },
  );

  events.sort((a, b) =>
    a.start_date === b.start_date ? a.event_id - b.event_id : a.start_date < b.start_date ? -1 : 1,
  );

  return events;
}

/** `footprints/events.json`'s text for `bodies`. */
function footprintsJson(now: Date, bodies: readonly Record<string, unknown>[], whitelist: readonly string[]): string {
  return JSON.stringify({ published_at: formatTimestamp(now), events: footprintsEvents(bodies, whitelist) });
}

/**
 * Whether `footprints/events.json` holds other events than `latest` and
 * `whitelist` build now (#282). Nothing else writes the JSON again when the
 * whitelist changes, or when a JSON from before the judgement still carries
 * the marks set by hand; this is what lets 「いま公開する」 and a whitelist
 * change bring it back. A JSON not written yet is outdated once there is an
 * event to put in it. Throws when R2 cannot be read; each caller decides what
 * that means for it.
 */
async function isOutdated(
  env: Env,
  latest: readonly LatestRevisionRow[],
  whitelist: readonly string[],
): Promise<boolean> {
  const built = JSON.stringify(footprintsEvents(liveBodies(latest, []), whitelist));
  const object = await env.PUBLIC_DATA.get(OBJECT_KEY);

  if (object === null) return built !== '[]';

  const stored = (await object.json()) as { events?: unknown };

  return JSON.stringify(stored.events ?? null) !== built;
}

/**
 * Writes `footprints/events.json` again when it is outdated (`isOutdated`):
 * what a change to the whitelist calls, so the timeline's 「出典の確認待ち」
 * follows it (#282). Built from every latest revision as any write is, so a
 * revision still waiting goes in too. True when the JSON is up to date
 * afterwards, false when it could not be read, built or written.
 */
export async function rejudgeFootprints(env: Env, now: Date): Promise<boolean> {
  try {
    const [latest, whitelist] = await Promise.all([latestRevisions(env, 'footprints_event'), readSourceWhitelist(env)]);

    if (!(await isOutdated(env, latest, whitelist))) return true;

    const outcome = await republish(env, footprintsTarget(whitelist), now);

    // A revision still waiting may have renamed or moved an event a milestone names, as any other write here.
    await republishMilestonesForEvents(env, now);

    return outcome.current;
  } catch {
    return false;
  }
}

const TARGET = 'footprints';

/**
 * What publishing.ts needs to know about あしあと, with the whitelist every
 * event's sources are judged by in the JSON it builds. The caller reads it
 * once a request, so the JSON written and the JSON built again to check the
 * write judge by the same list.
 */
function footprintsTarget(whitelist: readonly string[]): PublishTarget {
  return {
    entity: 'footprints_event',
    target: TARGET,
    objectKey: OBJECT_KEY,
    table: 'footprints_event',
    keyColumn: 'event_id',
    buildJson(_env: Env, now: Date, latest: readonly LatestRevisionRow[], changes: readonly RevisionChange[]): string {
      return footprintsJson(now, liveBodies(latest, changes), whitelist);
    },
  };
}

/**
 * The 400 a refused publish answers: every problem, and whether the fields
 * sent were saved anyway. `errors` carries the messages alone, the shape
 * every other refusal under /admin/api has.
 */
function refusalResponse(problems: readonly PublishProblem[], saved: boolean): Response {
  return jsonResponse({ errors: problems.map((p) => p.message), problems, saved }, { status: 400 });
}

/**
 * The answer when the fields were saved but the public JSON could not be
 * written, or could not be brought up to date after the change was recorded
 * (publishing.ts): 502, since what failed is R2 behind this worker, with
 * `saved: true` and the row as it now stands, so the screen can tell it
 * apart from a request that changed nothing, and say what to press next by
 * the status the row has now.
 */
async function notWrittenResponse(env: Env, eventId: number, outcome: Extract<PublishOutcome, { written: false }>) {
  const saved = await readEvent(env, eventId);

  return jsonResponse(
    {
      error: NOT_WRITTEN_TEXT,
      detail: `saved, but ${OBJECT_KEY} could not be written: ${outcome.error}`,
      saved: true,
      event: saved === null ? null : present(saved),
    },
    { status: 502 },
  );
}

/**
 * The 200 once a change reached the public JSON: the row as it now stands,
 * and what was recorded for it. When no revision was logged for it,
 * `notLoggedResponse`'s 404 or 409: the JSON was built again without the
 * change.
 */
async function writtenResponse(env: Env, eventId: number, outcome: Extract<PublishOutcome, { written: true }>) {
  if (outcome.revisionId === null) return await notLoggedResponse(env, eventId);

  const saved = await readEvent(env, eventId);

  return jsonResponse({
    event: saved === null ? null : present(saved),
    revisionId: outcome.revisionId,
    publicationId: outcome.publicationId,
  });
}

/** The answer when the row changed under a request that read it: published, withdrawn or saved elsewhere. */
function changedMeanwhileResponse(eventId: number): Response {
  return changedElsewhereResponse(`footprints event ${eventId} changed while this request was saving it`);
}

/**
 * The answer when the batch logged no revision for the row: 404 when it was
 * deleted, 409 when it was still there but no longer as the request read it.
 */
async function notLoggedResponse(env: Env, eventId: number): Promise<Response> {
  if ((await readEvent(env, eventId)) === null) return noEventResponse(eventId);

  return changedMeanwhileResponse(eventId);
}

/**
 * `RevisionChange.whileRow` for a batch whose row statements write only
 * while no revision was recorded since `revisionBefore`, and at the version
 * `held` names: the row was given `status`, its newest revision is still
 * that one, and it is at the version they leave it at (lib/edit-version.ts's
 * `writtenAt`) - subscriber-milestones-publish.ts's `leftAs` for an event.
 * All three hold exactly when those statements wrote the row.
 */
function leftAs(status: EventStatus, revisionBefore: number, held: HeldToVersion): string {
  // Written into the SQL, so never anything but an integer from D1.
  if (!Number.isSafeInteger(revisionBefore)) throw new Error(`not a revision id: ${revisionBefore}`);

  return `status = '${status}'
          AND (SELECT COALESCE(MAX(revision_id), 0) FROM revision
                WHERE entity = 'footprints_event'
                  AND entity_key = CAST(footprints_event.event_id AS TEXT)) = ${revisionBefore}${writtenAt(held)}`;
}

/**
 * The 502 when the row changed under the request - deleted, published,
 * withdrawn or saved elsewhere - so nothing was saved, but the JSON it had
 * already written could not be built again from `revision`.
 * `publication_write` keeps it behind, so the 公開 screen offers
 * 「いま公開する」.
 */
function notMendedResponse(eventId: number, error: string): Response {
  return jsonResponse(
    {
      error: NOT_WRITTEN_TEXT,
      detail: `footprints event ${eventId} changed while this request was saving it, and ${OBJECT_KEY} could not be built again without the change: ${error}`,
      saved: false,
    },
    { status: 502 },
  );
}

/**
 * Saves `fields` over `existing` and puts the result on the public timeline,
 * or refuses. 「公開」 on a draft and 「保存」 on a published row both come
 * here, and differ only in what a refusal leaves behind:
 *
 * - A draft's fields are saved anyway, and it stays a draft: a draft is
 *   where an event not ready yet belongs, and what was typed is kept
 * - A published row is left exactly as it was: saving it would leave the row
 *   and the public timeline saying different things (#277's decision 1d)
 *
 * When the JSON cannot be written, the fields are saved and nothing else
 * changes - a draft stays a draft, a published row keeps its last revision -
 * and 502 says so. When it was written but could not be brought up to date
 * after the revision was recorded, the row is published all the same, and
 * 502 says that too.
 *
 * Either row is written only while it is still as it was read, as
 * subscriber-milestones-publish.ts's `saveAndPublish` writes a milestone:
 * still published or still a draft, with no revision recorded since
 * `revisionBefore` - the event's newest revision, read before `existing`
 * was - and still at the version `held` names, which another screen's save
 * moves on even when it is a draft's and logs no revision (#307). The
 * revision is logged only while the row is at the version these statements
 * leave it at (`leftAs`), so a later save that read the same version as
 * another logs none either. One that changed is neither saved nor put on the public
 * timeline as this request has it, and 409 says so - or `notMendedResponse`'s
 * 502, when the JSON written before the batch could not be built again
 * without the change. The save that follows a JSON that could not be written
 * is held to `revisionBefore` too, so that it does not land over another
 * request's publish.
 */
async function saveAndPublish(
  env: Env,
  existing: FootprintsEvent,
  revisionBefore: number,
  held: HeldToVersion,
  fields: EventFields,
  now: Date,
): Promise<Response> {
  const eventId = existing.event.event_id;
  const wasPublished = existing.event.status === 'published';
  const next = withFields(existing, fields, 'published');
  const problems = publishProblems(next);

  if (problems.length > 0) {
    if (wasPublished) return refusalResponse(problems, false);

    // Saved only while it is still the draft it was read as: one published
    // in between is not written over with no revision, and 409 says so - or
    // 404, for one deleted in between.
    if (!savedRow(await env.DB.batch(saveStatements(env, eventId, fields, { whileStatus: 'draft', ...held })))) {
      return await notLoggedResponse(env, eventId);
    }

    return refusalResponse(problems, true);
  }

  const whitelist = await readSourceWhitelist(env);
  const outcome = await publishChange(
    env,
    footprintsTarget(whitelist),
    {
      key: String(eventId),
      action: 'publish',
      body: publicShapeOf(next, whitelist),
      whileRow: leftAs('published', revisionBefore, held),
    },
    saveStatements(env, eventId, fields, {
      status: 'published',
      whileStatus: wasPublished ? 'published' : 'draft',
      whileRevision: revisionBefore,
      ...held,
    }),
    now,
  );

  if (!outcome.written) {
    if (outcome.recorded) {
      // Nothing was saved, but the JSON written with the change could not
      // be built again without it: the public timeline may still show it.
      if (outcome.revisionId === null) return notMendedResponse(eventId, outcome.error);

      await republishMilestonesForEvents(env, now);
    } else {
      const fallback = await env.DB.batch(
        saveStatements(env, eventId, fields, {
          whileStatus: wasPublished ? 'published' : 'draft',
          whileRevision: revisionBefore,
          ...held,
          unlogged: wasPublished,
        }),
      );

      if (!savedRow(fallback)) return await notLoggedResponse(env, eventId);
    }

    return await notWrittenResponse(env, eventId, outcome);
  }

  // Even with no revision logged for it, the rebuild may have moved the
  // timeline on to another request's revision, which the milestones JSON
  // names events by.
  await republishMilestonesForEvents(env, now);

  return await writtenResponse(env, eventId, outcome);
}

/**
 * POST /admin/api/footprints/events/:eventId/publish - 「公開」. The body is
 * the event's fields, the same as a PUT's: what is typed is saved, checked
 * and published in this one request (#281). An event already published is
 * saved as `saveEvent` saves one.
 */
export async function publishEvent(
  env: Env,
  eventId: number,
  body: Record<string, unknown>,
  now: Date,
): Promise<Response> {
  const revisionBefore = await newestRevisionOf(env, eventId);
  const existing = await readEvent(env, eventId);

  if (existing === null) return noEventResponse(eventId);

  const held = heldToVersion(body, existing.event.edit_version, `footprints event ${eventId}`);

  if ('error' in held) return held.error;

  const fields = await validatedFields(env, body);

  if ('error' in fields) return fields.error;

  return await saveAndPublish(env, existing, revisionBefore, held, fields, now);
}

/**
 * POST /admin/api/footprints/bulk-publish - まとめて公開 (#321): `{ ids }`,
 * the events ticked on the list in the order it shows them, each published
 * as it is saved, in this one request - subscriber-milestones-publish.ts's
 * `publishMilestonesInBulk` for あしあと, with the same answer for each row.
 * A refused event is not saved, and an event that is gone, or whose saved
 * fields a save would no longer accept (a member no longer on the list), is
 * where the request stops.
 *
 * The milestones JSON is built again once, after the timeline was, as each
 * event's own 「公開」 does (`republishMilestonesForEvents`).
 */
export async function publishEventsInBulk(env: Env, body: Record<string, unknown>, now: Date): Promise<Response> {
  const ids = readBulkIds(body, isPositiveId);

  if ('error' in ids) return ids.error;

  // The newest revisions before the rows, as `publishEvent` reads them.
  const revisionsBefore = await newestRevisionsOf(env, 'footprints_event', ids.map(String));
  const saved = await readEvents(env, ids);
  const drafts = ids.flatMap((eventId) => {
    const row = saved.get(eventId);

    return row?.event.status === 'draft' ? [row] : [];
  });
  const [validated, whitelist] = await Promise.all([validatedSavedFields(env, drafts), readSourceWhitelist(env)]);
  const steps: BulkStep<number>[] = [];

  for (const eventId of ids) {
    const existing = saved.get(eventId);

    if (existing === undefined) {
      steps.push({ key: eventId, result: 'stopped', error: NO_EVENT_TEXT });
      break;
    }

    if (existing.event.status !== 'draft') {
      steps.push({ key: eventId, result: 'already_published' });
      continue;
    }

    const fields = validated.get(eventId)!;

    if ('error' in fields) {
      steps.push({ key: eventId, result: 'stopped', error: fields.error.message });
      break;
    }

    const next = withFields(existing, fields, 'published');
    const problems = publishProblems(next);

    if (problems.length > 0) {
      steps.push({ key: eventId, result: 'refused', error: problems.map((p) => p.message).join(' / ') });
      continue;
    }

    const revisionBefore = revisionsBefore.get(String(eventId))!;
    const held = { whileVersion: existing.event.edit_version };

    steps.push({
      key: eventId,
      publish: {
        change: {
          key: String(eventId),
          action: 'publish',
          body: publicShapeOf(next, whitelist),
          whileRow: leftAs('published', revisionBefore, held),
        },
        rowStatements: saveStatements(env, eventId, fields, {
          status: 'published',
          whileStatus: 'draft',
          whileRevision: revisionBefore,
          ...held,
        }),
      },
    });
  }

  let answer: BulkPublishAnswer<number>;

  try {
    answer = await publishInBulk(
      env,
      {
        target: footprintsTarget(whitelist),
        read: readEvents,
        goneText: NO_EVENT_TEXT,
        notWrittenText: NOT_WRITTEN_TEXT,
      },
      steps,
      now,
    );
  } catch (error) {
    // A batch that failed has the timeline built again from what was
    // recorded, which may have moved it on to other requests' revisions.
    await republishMilestonesForEvents(env, now);

    throw error;
  }

  // Recorded: the timeline may have moved on, even for a row whose revision
  // was not logged, since the rebuild takes in other requests' too.
  if (answer.rows.some((row) => row.result === 'published' || row.result === 'failed')) {
    await republishMilestonesForEvents(env, now);
  }

  return bulkResponse(answer);
}

/**
 * PUT /admin/api/footprints/events/:eventId - 「保存」. A draft is saved as a
 * draft (footprints.ts's `updateEvent`). A published event's save reaches
 * the public timeline at once, and is refused, leaving the row and the
 * timeline as they were, when the fields would not pass publishing.
 */
export async function saveEvent(
  env: Env,
  eventId: number,
  body: Record<string, unknown>,
  now: Date,
): Promise<Response> {
  const revisionBefore = await newestRevisionOf(env, eventId);
  const existing = await readEvent(env, eventId);

  if (existing === null) return noEventResponse(eventId);

  if (existing.event.status !== 'published') return await updateEvent(env, eventId, body);

  const held = heldToVersion(body, existing.event.edit_version, `footprints event ${eventId}`);

  if ('error' in held) return held.error;

  const fields = await validatedFields(env, body);

  if ('error' in fields) return fields.error;

  return await saveAndPublish(env, existing, revisionBefore, held, fields, now);
}

/**
 * POST /admin/api/footprints/events/:eventId/withdraw - 「非公開に戻す」.
 * The body is the event's fields, the same as a PUT's: what is typed is kept,
 * as the draft the event becomes. Takes the event off
 * `footprints/events.json`, then saves the fields as a draft and logs a
 * `withdraw` revision (a `null` body - the schema requires it, and there is
 * nothing left to publish). Nothing at all changes when the JSON cannot be
 * written, and 502 says so. When it was written but could not be brought up
 * to date after the revision was recorded, the event is a draft all the
 * same, and 502 says so with `saved: true`, as a publish's does. 409 for an
 * event that is not published - when it was read, or by the time the batch
 * runs: one withdrawn or saved again in between is not written over, and no
 * second `withdraw` revision is recorded. There is nothing on the timeline
 * to take off.
 */
export async function withdrawEvent(
  env: Env,
  eventId: number,
  body: Record<string, unknown>,
  now: Date,
): Promise<Response> {
  const revisionBefore = await newestRevisionOf(env, eventId);
  const saved = await readEvent(env, eventId);

  if (saved === null) return noEventResponse(eventId);

  const held = heldToVersion(body, saved.event.edit_version, `footprints event ${eventId}`);

  if ('error' in held) return held.error;

  if (saved.event.status !== 'published') return changedElsewhereResponse('only a published event can be withdrawn');

  const fields = await validatedFields(env, body);

  if ('error' in fields) return fields.error;

  const outcome = await publishChange(
    env,
    footprintsTarget(await readSourceWhitelist(env)),
    { key: String(eventId), action: 'withdraw', body: null, whileRow: leftAs('draft', revisionBefore, held) },
    saveStatements(env, eventId, fields, {
      status: 'draft',
      whileStatus: 'published',
      whileRevision: revisionBefore,
      ...held,
    }),
    now,
  );

  if (!outcome.written) {
    if (outcome.recorded && outcome.revisionId === null) return notMendedResponse(eventId, outcome.error);
    if (!outcome.recorded) {
      return refuse(502, refusal(NOT_WRITTEN_TEXT, `${OBJECT_KEY} could not be written: ${outcome.error}`));
    }

    await republishMilestonesForEvents(env, now);

    return await notWrittenResponse(env, eventId, outcome);
  }

  // Even with no revision logged for it, the rebuild may have moved the
  // timeline on to another request's revision, which the milestones JSON
  // names events by.
  await republishMilestonesForEvents(env, now);

  return await writtenResponse(env, eventId, outcome);
}

/** The `last_revision_id` of the newest `publication` row for `target`, or 0 when there has never been one. */
async function lastPublishedRevisionId(env: Env, target: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT last_revision_id FROM publication WHERE target = ?1 ORDER BY publication_id DESC LIMIT 1`,
  )
    .bind(target)
    .first<{ last_revision_id: number }>();

  return row?.last_revision_id ?? 0;
}

/**
 * GET /admin/api/footprints/pending.
 *
 * "公開を待っているもの": an entity whose latest revision is newer than the
 * last time the JSON was written. "公開後に変更あり": a `published` event
 * whose working row no longer matches the `publish` revision that made it
 * live - comparing the parsed shapes rather than the raw JSON text, so a
 * difference in key order alone is not reported as a change.
 *
 * Since #281 every publish writes the JSON, so nothing waits once the rows
 * from before it have been published again; and a published row changes
 * only together with its revision, unless the JSON could not be written.
 *
 * `behind`: a write of the JSON was sent that no check found up to date
 * since (publishing.ts's `isBehind`), so the JSON may say something
 * `revision` does not, with nothing waiting to show it.
 *
 * `outdated`: the JSON holds other events than the revisions and today's
 * whitelist build (`isOutdated`), so 「いま公開する」 has something to write.
 */
export async function pendingFootprints(env: Env): Promise<Response> {
  const [{ pending, latest }, whitelist] = await Promise.all([readWaiting(env), readSourceWhitelist(env)]);

  const { results: publishedEvents } = await env.DB.prepare(
    `SELECT event_id FROM footprints_event WHERE status = 'published' ORDER BY event_id`,
  ).all<{ event_id: number }>();

  // Three queries for every published event's row, members and sources
  // together, rather than three per event: readEvents batches what a loop
  // calling readEvent once per id would otherwise ask for one at a time.
  const byId = await readEvents(
    env,
    publishedEvents.map((row) => row.event_id),
  );

  const latestByKey = new Map(latest.map((row) => [row.entity_key, row]));
  const changed: { eventId: number; title: string }[] = [];

  for (const { event_id: eventId } of publishedEvents) {
    const revision = latestByKey.get(String(eventId));

    if (revision === undefined || revision.body === null) continue;

    const saved = byId.get(eventId);

    if (saved === undefined) continue;

    // Both judged by today's whitelist, as the JSON is: a change to the
    // whitelist alone is not a change to the row.
    const current = JSON.stringify(publicShapeOf(saved, whitelist));
    const publishedBody = JSON.stringify(
      judgedAgain(currentShape(JSON.parse(revision.body) as Record<string, unknown>), whitelist),
    );

    if (current !== publishedBody) changed.push({ eventId, title: saved.event.title });
  }

  // An R2 that cannot be read says nothing about the rest of the answer.
  const [behind, outdated] = await Promise.all([
    isBehind(env, TARGET),
    isOutdated(env, latest, whitelist).catch(() => false),
  ]);

  return jsonResponse({ pending, changed, behind, outdated });
}

export interface WaitingFootprintsEntry {
  eventId: number;
  latestAction: string;
}

/**
 * Every event whose latest revision is newer than the last time the JSON was
 * written - what "いま公開する" would act on. `pendingFootprints` and the
 * sidebar's mark (drafts.ts) both read it here, so the two cannot
 * count differently.
 */
export async function waitingFootprints(env: Env): Promise<WaitingFootprintsEntry[]> {
  return (await readWaiting(env)).pending;
}

/**
 * Whether 「いま公開する」 writes the JSON with nothing waiting: it may be
 * behind (`isBehind`), or it is outdated (`isOutdated`). Throws when R2
 * cannot be read: the sidebar's mark (drafts.ts) reads it here, and an
 * answer it cannot give must not read as "up to date".
 */
export async function footprintsNeedsWrite(env: Env): Promise<boolean> {
  if (await isBehind(env, TARGET)) return true;

  const [latest, whitelist] = await Promise.all([latestRevisions(env, 'footprints_event'), readSourceWhitelist(env)]);

  return isOutdated(env, latest, whitelist);
}

/** `waitingFootprints`, with the latest revisions it was worked out from left in for `pendingFootprints` to compare against. */
async function readWaiting(env: Env): Promise<{ pending: WaitingFootprintsEntry[]; latest: LatestRevisionRow[] }> {
  const [lastRevisionId, latest] = await Promise.all([
    lastPublishedRevisionId(env, 'footprints'),
    latestRevisions(env, 'footprints_event'),
  ]);

  const pending = latest
    .filter((row) => row.revision_id > lastRevisionId)
    .map((row) => ({ eventId: Number(row.entity_key), latestAction: row.action }));

  return { pending, latest };
}

/**
 * POST /admin/api/footprints/publish - "いま公開する". Builds
 * `footprints/events.json` from the latest `revision` of every
 * `footprints_event` entity whose latest action is not `withdraw`, writes it
 * to `PUBLIC_DATA`, and appends one `publication` row. Nothing is written,
 * and 200 answers `{ published: false }`, when there is nothing newer than
 * the last time the JSON was written, the JSON is not counted as behind
 * (`isBehind`) and it is not outdated (`isOutdated`): one that is behind may
 * say what no revision says, which only a build from `revision` takes back
 * out, and one that is outdated was judged by another whitelist.
 *
 * Pressed from the あしあと list while the JSON needs it (#285): a row left
 * waiting from before #281, a JSON that may be behind or one that is
 * outdated. The next publish of any event builds from the same revisions too.
 *
 * Written through publishing.ts's `republish`, which checks the JSON again
 * after writing it as a publish does: a 「公開」 recorded while this was
 * building would otherwise be written over. 502 when the JSON could not be
 * brought up to date, with no `publication` row recorded for it.
 */
export async function publishFootprintsNow(env: Env, now: Date): Promise<Response> {
  const [lastRevisionId, latest, whitelist] = await Promise.all([
    lastPublishedRevisionId(env, 'footprints'),
    latestRevisions(env, 'footprints_event'),
    readSourceWhitelist(env),
  ]);

  const newestRevisionId = latest.reduce((max, row) => Math.max(max, row.revision_id), 0);

  if (
    newestRevisionId <= lastRevisionId &&
    !(await isBehind(env, TARGET)) &&
    // An R2 that cannot be read is written to, and the write says why it failed.
    !(await isOutdated(env, latest, whitelist).catch(() => true))
  ) {
    return jsonResponse({ published: false });
  }

  const outcome = await republish(env, footprintsTarget(whitelist), now);

  await republishMilestonesForEvents(env, now);

  if (!outcome.current) {
    return refuse(502, refusal(NOT_WRITTEN_TEXT, `${OBJECT_KEY} could not be brought up to date: ${outcome.error}`));
  }

  return jsonResponse({
    published: true,
    publicationId: outcome.publicationId,
    eventCount: liveBodies(outcome.latest, []).length,
    byteLength: outcome.byteLength,
  });
}
