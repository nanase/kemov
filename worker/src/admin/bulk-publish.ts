import type { Env } from '../lib/env';
import { jsonResponse } from '../lib/json';
import { refusal, refuse, REQUEST_FAILED } from '../lib/refusal';
import { CHANGED_ELSEWHERE_TEXT } from '../../../src/admin/lib/changed-elsewhere';
import {
  BULK_PUBLISH_LIMIT,
  type BulkPublishAnswer,
  type BulkRowAnswer,
} from '../../../src/admin/lib/bulk-publish-answer';
import { publishChanges, type ChangeToPublish, type PublishTarget } from './publishing';

/**
 * まとめて公開 (#321): the drafts ticked on 登録者数の節目, あしあと or ジェネット楽曲一覧,
 * published in one request. Each list's own module reads the rows, checks
 * them as its own 「公開」 does, and hands this what it found; this writes
 * the public JSON once for all the rows let through (publishing.ts's
 * `publishChanges`) and says what became of each.
 */

/**
 * The ids a まとめて公開 body names - `{ ids: [...] }`, each one `isKey`, none
 * twice, at least one and at most `BULK_PUBLISH_LIMIT` - or the 400 for a
 * body the screen could not have sent.
 */
export function readBulkIds<K>(
  body: Record<string, unknown>,
  isKey: (value: unknown) => value is K,
): K[] | { error: Response } {
  const { ids } = body;
  const fail = (detail: string) => ({ error: refuse(400, refusal(REQUEST_FAILED, detail)) });

  if (!Array.isArray(ids) || ids.length === 0) return fail('ids must be a non-empty array');
  if (ids.length > BULK_PUBLISH_LIMIT) return fail(`ids must have at most ${BULK_PUBLISH_LIMIT} entries`);
  if (!ids.every(isKey)) return fail('ids has an entry that is not an id');
  if (new Set(ids).size !== ids.length) return fail('ids has an entry twice');

  return ids;
}

/** `readBulkIds`' `isKey` for a list whose ids are numbers: a whole number from 1 up. */
export function isPositiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * What a list's module found for one row, in the order the rows were sent:
 * an answer already, or a change to publish. A `stopped` row is the last:
 * the rows after it are not looked at.
 */
export type BulkStep<K> = BulkRowAnswer<K> | { key: K; publish: ChangeToPublish };

/** What `publishInBulk` needs to say about the rows that `publishChanges` left out, and to write. */
export interface BulkTarget<K> {
  target: PublishTarget;
  /** The rows among `keys` that are still there, keyed by their key: the list's own read of several rows. */
  read(env: Env, keys: readonly K[]): Promise<ReadonlyMap<K, unknown>>;
  /** The sentence for a row that is gone. */
  goneText: string;
  /** The sentence for a JSON that could not be written. */
  notWrittenText: string;
}

/**
 * Publishes every row of `steps` that has a change in one `publishChanges`,
 * and answers what became of each row.
 *
 * When the JSON cannot be written, nothing is recorded: the first row with a
 * change is `stopped` there, as the request for it alone would have been, and
 * the rows after it are not answered - not tried, for the screen. A row
 * whose revision was not logged was changed by another screen, or deleted,
 * between the read and the batch: `failed`, and the rest go on. So do the
 * rows recorded while the JSON could not be brought up to date with them:
 * they are published, but the public site may not have them yet, and the list
 * offers 「本番に反映」 (publishing.ts's `isBehind`). `behind` says so, and the
 * screen sends no more rows after it.
 *
 * Once the batch has run, nothing here throws: the rows are recorded, and an
 * error would leave the screen saying none of them were.
 */
export async function publishInBulk<K>(
  env: Env,
  bulk: BulkTarget<K>,
  steps: readonly BulkStep<K>[],
  now: Date,
): Promise<BulkPublishAnswer<K>> {
  const toPublish = steps.flatMap((step) => ('publish' in step ? [step] : []));

  if (toPublish.length === 0) return { rows: steps as BulkRowAnswer<K>[], behind: false };

  const outcome = await publishChanges(
    env,
    bulk.target,
    toPublish.map((step) => step.publish),
    now,
  );

  if (!outcome.written && !outcome.recorded) {
    const firstIndex = steps.findIndex((step) => 'publish' in step);

    return {
      rows: [
        ...(steps.slice(0, firstIndex) as BulkRowAnswer<K>[]),
        { key: steps[firstIndex]!.key, result: 'stopped', error: bulk.notWrittenText },
      ],
      behind: false,
    };
  }

  const notLogged = toPublish.filter((_, index) => outcome.logged[index]!.revisionId === null).map((s) => s.key);
  const gone = await goneAmong(env, bulk, notLogged);
  const answers = new Map(
    toPublish.map((step, index): [K, BulkRowAnswer<K>] => {
      const { revisionId } = outcome.logged[index]!;

      // Not logged, and the JSON written with it could not be built again
      // without it: the public site may still show it.
      if (revisionId === null && !outcome.written) {
        return [step.key, { key: step.key, result: 'failed', error: bulk.notWrittenText }];
      }

      if (revisionId === null) {
        return [
          step.key,
          { key: step.key, result: 'failed', error: gone.has(step.key) ? bulk.goneText : CHANGED_ELSEWHERE_TEXT.save },
        ];
      }

      return [
        step.key,
        outcome.written
          ? { key: step.key, result: 'published' }
          : { key: step.key, result: 'failed', error: bulk.notWrittenText },
      ];
    }),
  );

  return { rows: steps.map((step) => ('publish' in step ? answers.get(step.key)! : step)), behind: !outcome.written };
}

/**
 * The keys among `keys` whose rows are gone. A read that fails counts none
 * as gone: the row is then said to have changed, which it did either way.
 */
async function goneAmong<K>(env: Env, bulk: BulkTarget<K>, keys: readonly K[]): Promise<Set<K>> {
  if (keys.length === 0) return new Set();

  try {
    const rows = await bulk.read(env, keys);

    return new Set(keys.filter((key) => !rows.has(key)));
  } catch {
    return new Set();
  }
}

/** The 200 a まとめて公開 answers. */
export function bulkResponse<K>(answer: BulkPublishAnswer<K>): Response {
  return jsonResponse(answer);
}
