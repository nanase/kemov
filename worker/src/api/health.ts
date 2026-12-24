import { BACKED_UP_TABLES, backupKey, dayOf, daysBetween, daysPresent, OMITTED_METADATA } from '../lib/backup';
import type { Env } from '../lib/env';
import {
  CHAT_REPLAY_ACTIVITY_STALE_MINUTES,
  isBackupStale,
  isRetentionStale,
  isTimestampStale,
  isVideoSweepBehind,
  JOB_SUCCESS_STALE_MINUTES,
  NO_REPLAY_RECENT_DAYS,
  NO_REPLAY_STALE_COUNT,
} from '../lib/health-thresholds';
import { formatTimestamp } from '../lib/time';

/**
 * GET /api/health
 *
 * When each collection job last succeeded, which is what #71 watches, and
 * since #115 what R2 holds of the nightly backup, which `collect_task` cannot
 * answer because that job writes none of its rows. Since #223, also whether
 * the hourly deletion is keeping D1 inside 30 days, read the same way from
 * what D1 holds.
 *
 * Reported per job rather than as one number for the worker. The jobs fail
 * independently - runScheduled catches each one's errors so that one failing
 * never stops the others - so a single figure would only go stale once every
 * job had stopped, which is the one case nobody needs a monitor to notice.
 * `backup` is kept apart from `jobs` for the same reason it needs its own
 * read: it answers a different question from a different source.
 */

/** The jobs this reports on, paired with the `collect_task.kind` each uses. */
const JOBS = [
  { job: 'channel-stats', kind: 'channel_stats' },
  { job: 'video-discover', kind: 'video_discover' },
  { job: 'video-update', kind: 'video_update' },
  { job: 'chat-replay', kind: 'chat_replay' },
] as const;

type JobName = (typeof JOBS)[number]['job'];

/**
 * What one job's collect_task rows say about it.
 *
 * Queued and failing are counted apart rather than added together. They are
 * not the same news: chat-replay keeps a row per video as its resume position,
 * so a queue of thousands is that job working normally, while one failing row
 * is a video it cannot read. A single figure covering both would be a number
 * that goes up when the job is busy and up when the job is broken.
 *
 * The two timestamps are apart for the same sort of reason. lastActivityAt
 * says whether the job is running, because a tick that failed wrote a row too;
 * lastSuccessAt says whether it is getting anywhere. A job that runs every
 * tick and fails every one of them has a fresh activity beside a stale
 * success, and a job nothing is calling any more has both stale. The missing
 * YOUTUBE_API_KEY was the first of those for two and a half hours (#89), and
 * neither field says so on its own.
 */
interface JobHealth {
  job: JobName;
  /** When this job last produced data. Null means it never has. */
  lastSuccessAt: string | null;
  /**
   * When this job last wrote anything at all, success or failure. Null means
   * it never has.
   *
   * lastSuccessAt cannot answer "is it running": a job that fails on every
   * tick has a stale one, and so does a job nothing is calling any more. This
   * separates them, because a failure gets written down too.
   */
  lastActivityAt: string | null;
  /** Work due or in hand. For chat-replay this is the backlog, not trouble. */
  queued: number;
  /**
   * Targets put off until a set time without having failed: for chat-replay,
   * streams whose replay YouTube has not made yet (#343). Apart from `queued`
   * because nothing is meant to happen to them until then.
   */
  waiting: number;
  /** Targets it is backing off from and will try again. */
  failing: number;
  /**
   * When one of those last failed.
   *
   * Reported because a count on its own does not say whether the failures are
   * still happening. A row that failed 25 times and stopped being retried
   * looks the same as one failing now, and only the second is worth waking
   * for - the difference is in this timestamp, not in the count.
   */
  lastFailureAt: string | null;
  /**
   * The most consecutive failures any one of its targets is sitting on.
   *
   * `failing` says how many targets are in trouble and lastFailureAt says
   * whether they still are. Neither says how long any one of them has been at
   * it, which is what tells a blip from a target nothing will ever fix.
   *
   * It reads as consecutive because attempts goes back to zero the moment a
   * target succeeds (#90). Before that it did not, and a row could sit at 25
   * long after the trouble had passed.
   */
  maxAttempts: number;
  /**
   * Targets it has settled as not there.
   *
   * Not a fault: a deleted video is an answer. A jump in it is how "the thing
   * deciding what is unavailable has broken" first shows, and for chat-replay
   * that is what the count below is for.
   */
  unavailable: number;
  /**
   * For chat-replay, the streams settled within `NO_REPLAY_RECENT_DAYS` as
   * having no chat replay while the video itself can still be watched. A video
   * that went away is settled the same way and says nothing about the replay
   * being read wrongly, so it is left out. Null for the other jobs.
   */
  recentlyWithoutReplay: number | null;
  /** Whether this job has crossed #110's threshold and should be treated as down. */
  stale: boolean;
}

/**
 * What R2 says about one backed-up table, per #115.
 *
 * `collect_task` cannot answer this - the backup job writes none of its
 * rows - so this is read from the bucket instead: the newest day it holds a
 * file for, and how many days ago that is. Most tables write today's date,
 * but `channel_snapshot` and `revision` write yesterday's even when nothing
 * is wrong (see `BACKED_UP_TABLES` in ../lib/backup.ts), which is why `stale`
 * is read against a per-table baseline (#110's `isBackupStale`) rather than
 * the same `daysAgo` figure for every table.
 */
interface BackupHealth {
  table: string;
  /** The newest day R2 has a file for. Null means it has none. */
  latestDate: string | null;
  /** How many days ago that day was. Null when latestDate is null. */
  daysAgo: number | null;
  /**
   * Files the backup job should already have deleted: older than the table's
   * `expireDays` by a day or more (#223). Always 0 for a table without one.
   */
  expiredFiles: number;
  /**
   * For a table with `keep`, how many rows the newest file left out that it
   * should have been able to write - for `video`, available videos last
   * fetched too long ago (#223). Null for a table without `keep`, and for a
   * file written before the count was recorded.
   */
  omittedAlarming: number | null;
  /**
   * Whether this table has crossed #110's threshold and should be treated as
   * behind, or since #223 still holds an expired file or left out a row it
   * should not have.
   */
  stale: boolean;
}

/**
 * How far behind video-update's sweep is (#223). A warning, not a fault: it
 * does not change the status code. `behind` is the early notice before the
 * backup starts leaving available videos out of `video/`, which does.
 */
interface VideoSweepHealth {
  /** The least recent `fetched_at` of an available video. Null when there is none. */
  oldestFetchedAt: string | null;
  /** Whether that is past `VIDEO_SWEEP_WARNING_HOURS`. */
  behind: boolean;
}

/**
 * What D1 says about the deletion ../collector/retention.ts does (#223).
 *
 * Read from what is left, not from whether the job ran - the same choice
 * #115 made for the backup. The job writes no `collect_task` row, and a job
 * that runs every hour and deletes nothing, because its WHERE clause is
 * wrong, is the failure this has to catch as well.
 */
interface RetentionHealth {
  /** The oldest `channel_snapshot` row. Null when there is none. */
  oldestSnapshotAt: string | null;
  /** The oldest `last_available_at` among unavailable videos. Null when there is none. */
  oldestUnavailableVideoAt: string | null;
  /**
   * Unavailable videos with no `last_available_at`, restored from a backup
   * older than the column. Nothing says they are inside 30 days, so they
   * count as behind until the job's next run deletes them.
   */
  undatedUnavailableVideos: number;
  /** Whether either oldest instant is past 30 days and a tick, or an undated video is waiting. */
  stale: boolean;
}

/** A count R2 metadata carries as a string, or null when it is absent or not a count. */
function readCount(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;

  return Number(value);
}

interface TaskState {
  kind: string;
  state: string;
  n: number;
  at: string | null;
  attempts: number | null;
  /** The earliest next_attempt_at among them. */
  due: string | null;
}

const countOf = (rows: TaskState[], kind: string, ...states: string[]) =>
  rows.filter((row) => row.kind === kind && states.includes(row.state)).reduce((total, row) => total + row.n, 0);

const rowOf = (rows: TaskState[], kind: string, state: string) =>
  rows.find((row) => row.kind === kind && row.state === state);

/**
 * The highest attempts on a row of this job that is still failing.
 *
 * Only the failing rows, because recordAbsent leaves attempts where it found
 * them: a settled row can carry a large one for ever, and reporting it would
 * be reporting trouble that is over.
 */
const worstAttempts = (rows: TaskState[], kind: string) => rowOf(rows, kind, 'failed')?.attempts ?? 0;

/**
 * Success is read from the newest 'done' row of that job's own kind, not from
 * the absence of failures and not from the tables the jobs write into.
 *
 * The failure side cannot answer it: a job that has never run and a job that
 * is failing look identical from there, and only one of those is an emergency.
 *
 * The result tables cannot answer it either, which took a second look to see.
 * `video.fetched_at` moves when either video job writes, so reading it would
 * give both the same instant - and video-update runs every tick, so
 * video-discover could stop entirely and its answer would keep advancing.
 * That is not an imprecision, it is a job failing invisibly.
 *
 * Every job writes a 'done' row per target on each successful run, so the
 * newest of them says when this job last produced something of its own.
 *
 * It is not a per-tick heartbeat, which this said until #71 and which was only
 * ever true of three of the four. channel-stats writes a row for each of the
 * eleven channels every ten minutes; video-discover writes one per channel on
 * every tick that reads a playlist (#90), which is why a day with no new
 * videos does not read as a stoppage; and video-update writes up to fifty on a
 * sweep whose lack of a WHERE clause is what keeps it from running out of
 * work. Those three always have something to do, so a quiet one has stopped.
 *
 * chat-replay is the exception. It writes a 'done' row only once a whole video
 * has been counted, which was four ticks out of twenty-eight when it was
 * measured, and a tick with nothing due and no scan to run writes nothing at
 * all. Quiet is what working looks like there once its queue is empty, so it
 * is stopped only while `queued` is above zero - which is the reading #71 asks
 * for, and the reason that field is beside these two.
 *
 * That leaves one thing this endpoint cannot see. A chat-replay that is broken
 * while its queue is empty writes nothing, and so does one that is working
 * with nothing to do; no field here separates them, and none could, because a
 * job with no work leaves no evidence. The wait it costs a monitor has a
 * ceiling, though. The scan runs on a tick with nothing due, one minute in
 * ten, and it refills from every ended stream with no count against it, so a
 * queue that empties with work still outstanding is full again inside ten
 * minutes and the rule above applies from there. It stays empty only when
 * there is nothing left to count, which is what this job having caught up
 * looks like.
 *
 * How long is too long is #110's `CHAT_REPLAY_ACTIVITY_STALE_MINUTES`, read
 * only while `queued` is above zero for the reason above: a queue that is
 * empty because there is nothing left to count must not fire the same
 * threshold that a queue stuck behind a broken job would. A stream waiting for
 * its replay is out of `queued` until its time comes, and the wait before it
 * was due is not counted against the job (#343).
 *
 * One more thing makes chat-replay stale: settling too many videos as having
 * no chat, which is `NO_REPLAY_STALE_COUNT`. #343 did that for
 * three months while everything above read healthy.
 *
 * The rows are grouped by kind and never by what a target id looks like.
 * video_discover holds two sorts of target in one kind, a channel whose
 * playlist would not load and a video that would not be written, and telling
 * them apart by the id is a trap: a channel id is 24 characters and a video id
 * is 11, but a video id can begin 'UC' as well, and one in production does.
 * Anything needing them apart has to join to `channel` or `video`, and nothing
 * here needs them apart - the newest 'done' row of the kind is the job's
 * heartbeat whichever sort of target it belongs to.
 */
export async function health(
  env: Env,
  now: Date = new Date(),
): Promise<{
  jobs: JobHealth[];
  backup: BackupHealth[];
  retention: RetentionHealth;
  videoSweep: VideoSweepHealth;
  databaseReadAt: string;
}> {
  const today = dayOf(formatTimestamp(now));
  const backup = await Promise.all(
    BACKED_UP_TABLES.map(async (table): Promise<BackupHealth> => {
      const days = [...(await daysPresent(env.BACKUP, table.name))].sort();
      const latestDate = days.length === 0 ? null : days[days.length - 1];
      const daysAgo = latestDate === null ? null : daysBetween(latestDate, today);
      // A day past expireDays rather than on it: the job deletes a file the
      // night it reaches its age, and until 00:20 that night it is still there.
      const expiredFiles =
        table.expireDays === undefined ? 0 : days.filter((day) => daysBetween(day, today) > table.expireDays!).length;
      const omittedAlarming =
        table.keep === undefined || latestDate === null
          ? null
          : readCount(
              (await env.BACKUP.head(backupKey(table.name, latestDate)))?.customMetadata?.[OMITTED_METADATA.alarming],
            );

      return {
        table: table.name,
        latestDate,
        daysAgo,
        expiredFiles,
        omittedAlarming,
        stale: isBackupStale(table.name, daysAgo) || expiredFiles > 0 || (omittedAlarming ?? 0) > 0,
      };
    }),
  );

  const oldest = await env.DB.prepare(
    `SELECT (SELECT min(fetched_at) FROM channel_snapshot) AS snapshot,
            (SELECT min(last_available_at) FROM video WHERE availability = 'unavailable') AS video,
            (SELECT count(*) FROM video WHERE availability = 'unavailable' AND last_available_at IS NULL) AS undated,
            (SELECT min(fetched_at) FROM video WHERE availability <> 'unavailable') AS available`,
  ).first<{ snapshot: string | null; video: string | null; undated: number; available: string | null }>();
  const videoSweep: VideoSweepHealth = {
    oldestFetchedAt: oldest?.available ?? null,
    behind: isVideoSweepBehind(oldest?.available ?? null, now),
  };
  const undatedUnavailableVideos = oldest?.undated ?? 0;
  const retention: RetentionHealth = {
    oldestSnapshotAt: oldest?.snapshot ?? null,
    oldestUnavailableVideoAt: oldest?.video ?? null,
    undatedUnavailableVideos,
    stale:
      isRetentionStale(oldest?.snapshot ?? null, now) ||
      isRetentionStale(oldest?.video ?? null, now) ||
      undatedUnavailableVideos > 0,
  };

  const { results } = await env.DB.prepare(
    `SELECT kind, CASE WHEN state = 'pending' AND next_attempt_at > ?1 THEN 'waiting' ELSE state END AS state,
            count(*) AS n, max(updated_at) AS at, max(attempts) AS attempts, min(next_attempt_at) AS due
       FROM collect_task
      GROUP BY 1, 2`,
  )
    .bind(formatTimestamp(now))
    .all<TaskState>();

  const withoutReplay =
    (await env.DB.prepare(
      `SELECT count(*) AS n
         FROM collect_task t
         JOIN video v ON v.video_id = t.target_id
        WHERE t.kind = 'chat_replay'
          AND t.state = 'unavailable'
          AND t.updated_at >= ?1
          AND v.availability NOT IN ('private', 'unavailable')`,
    )
      .bind(formatTimestamp(new Date(now.getTime() - NO_REPLAY_RECENT_DAYS * 86_400_000)))
      .first<number>('n')) ?? 0;

  /**
   * The newest updated_at among this job's rows in the states named, or among
   * all of its rows when no state is named.
   */
  const newest = (kind: string, ...states: string[]) =>
    results
      .filter((row) => row.kind === kind && (states.length === 0 || states.includes(row.state)))
      .reduce<string | null>(
        (latest, row) => (row.at !== null && (latest === null || row.at > latest) ? row.at : latest),
        null,
      );

  return {
    jobs: JOBS.map(({ job, kind }) => {
      // Null says "never", which a monitor has to tell apart from "a while
      // ago". chat-replay answers null today: it has been failing in
      // production and has never finished one.
      const lastSuccessAt = newest(kind, 'done');
      // No state named: a tick that failed wrote a row too, and that is the
      // point of reading this one.
      const lastActivityAt = newest(kind);
      const queued = countOf(results, kind, 'pending', 'running');
      const recentlyWithoutReplay = job === 'chat-replay' ? withoutReplay : null;

      // Since when there has been work and no sign of anyone at it: the last
      // write, or the moment the work came due if that is later. A video in
      // hand was work already, so with one of those it is the last write.
      const due = rowOf(results, kind, 'running') ? null : (rowOf(results, kind, 'pending')?.due ?? null);
      const idleSince = lastActivityAt !== null && due !== null && due > lastActivityAt ? due : lastActivityAt;

      // chat-replay's queue empties on a normal day once it has caught up
      // (see the comment above), so lastSuccessAt going stale is not on its
      // own trouble for it the way it is for the other three - only a queue
      // that is not being worked on is, or too many videos settled as having
      // no chat.
      const stale =
        job === 'chat-replay'
          ? (queued > 0 && isTimestampStale(idleSince, CHAT_REPLAY_ACTIVITY_STALE_MINUTES, now)) ||
            withoutReplay >= NO_REPLAY_STALE_COUNT
          : isTimestampStale(lastSuccessAt, JOB_SUCCESS_STALE_MINUTES, now);

      return {
        job,
        lastSuccessAt,
        lastActivityAt,
        queued,
        waiting: countOf(results, kind, 'waiting'),
        failing: countOf(results, kind, 'failed'),
        lastFailureAt: newest(kind, 'failed'),
        maxAttempts: worstAttempts(results, kind),
        unavailable: countOf(results, kind, 'unavailable'),
        recentlyWithoutReplay,
        stale,
      };
    }),
    backup,
    retention,
    videoSweep,
    // When these figures were read. A cached answer keeps the reading's time
    // rather than taking the reader's, which is what makes a stale answer
    // recognisable as one.
    databaseReadAt: formatTimestamp(now),
  };
}

/**
 * Whether `health`'s answer should be served as HTTP 503, per #110: true as
 * soon as one job or one backed-up table is `stale`, or since #223 the
 * retention is.
 *
 * A boolean rather than a count, because the caller's only use for this is
 * choosing a status code - counting how many things are wrong is what `jobs`
 * and `backup` are already for.
 *
 * `!== false` rather than `=== true`, because of where this is actually read
 * from: `statusOf` on `cachedJson` calls it on a body pulled back out of the
 * edge cache, which can outlive a deploy. For up to CACHE_SECONDS after this
 * PR ships, that entry can still be one the previous version of `health`
 * wrote - a shape with no `stale` field at all, which TypeScript's own type
 * for `result` cannot see past `statusFor`'s cast. `=== true` would read that
 * missing field as `undefined`, and `undefined === true` is false: an
 * inherited healthy-looking cache entry would answer 200 regardless of
 * whether the state it describes actually is. `!== false` fails the other
 * way instead - anything that is not affirmatively "not stale" counts as
 * stale - so the one deploy-transition window this endpoint cannot avoid errs
 * toward paging on an old answer rather than staying quiet on one.
 */
export function isUnhealthy(result: {
  jobs: JobHealth[];
  backup: BackupHealth[];
  retention: Pick<RetentionHealth, 'stale'>;
}): boolean {
  return (
    result.jobs.some((job) => job.stale !== false) ||
    result.backup.some((table) => table.stale !== false) ||
    result.retention.stale !== false
  );
}

/**
 * The HTTP status /api/health should answer with, read from its own JSON body.
 *
 * `body` is `unknown` rather than `health`'s own return type because this is
 * `cachedJson`'s `statusOf`, called on a body that has been round-tripped
 * through the Cache API's storage as JSON - the object `health` built is long
 * gone by then, and all that is left is whatever `JSON.parse` gives back. The
 * shape mostly survives that trip (booleans, strings, numbers and arrays all
 * do), but `jobs` and `backup` themselves are not guaranteed to be there: an
 * inherited cache entry can be old enough to predate `backup` entirely (#115
 * added it after #71 shipped `jobs` alone), or `retention` (#223).
 *
 * Never throws. Two of `cachedJson`'s three call sites are outside anywhere
 * that catches - the fresh hit is above its own try, and the stale fallback
 * is itself inside a catch, where a second throw is not caught by the first.
 * A `TypeError` from `.some()` on a body shaped unlike this would surface as
 * an unrelated 500, on exactly the paths meant to answer instead of failing.
 * Whatever does not look like `{ jobs: [...], backup: [...], retention: {...} }` is graded
 * unhealthy rather than risked - the same direction `isUnhealthy` already
 * takes for a job or a table missing `stale` alone, extended to the body
 * missing the arrays themselves.
 */
export function statusFor(body: unknown): number {
  if (typeof body !== 'object' || body === null) return 503;

  const { jobs, backup, retention } = body as { jobs?: unknown; backup?: unknown; retention?: unknown };

  if (!Array.isArray(jobs) || !Array.isArray(backup)) return 503;
  if (typeof retention !== 'object' || retention === null) return 503;

  return isUnhealthy({ jobs, backup, retention } as {
    jobs: JobHealth[];
    backup: BackupHealth[];
    retention: RetentionHealth;
  })
    ? 503
    : 200;
}
