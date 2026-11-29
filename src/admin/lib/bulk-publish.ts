/**
 * まとめて公開 on the 登録者数の節目, あしあと and ジェネット楽曲一覧 lists
 * (#237, #283, #285): the drafts ticked in the list's select column, sent in
 * one request to the list's own `POST .../bulk-publish` (#321). The worker
 * publishes each row as it is saved, with the check and the `publish`
 * revision its edit panel's own 「公開」 gives it, and writes the public JSON
 * once for all of them.
 */

import { BULK_PUBLISH_LIMIT, type BulkPublishAnswer } from './bulk-publish-answer';

/** What a list row needs for the select column: only a draft can be ticked. */
export interface BulkRow {
  status: string;
}

export interface BulkPublishSkip<T> {
  row: T;
  /** The worker's own message for the refused check. */
  reason: string;
}

export interface BulkPublishOutcome<T> {
  total: number;
  /** Rows this run published. */
  published: number;
  /**
   * Rows already published by the time the worker read them, which nothing
   * was written for. Not counted as published: another request may have
   * recorded the publish and then failed to write the public JSON.
   */
  alreadyPublished: number;
  skipped: BulkPublishSkip<T>[];
  /** The row whose failure stopped the run, or null when every row was tried. Rows after it were not. */
  stopped: BulkPublishSkip<T> | null;
}

/**
 * Whether a row can be ticked: a draft. A row already published is left
 * alone even though publishing it again is allowed - that is how a changed
 * row gets a new revision, and doing it in bulk would do it to rows nobody
 * looked at.
 */
export function isTickable(row: BulkRow): boolean {
  return row.status === 'draft';
}

/** The keys of the rows `shown` lets be ticked, in the order the list shows them. */
export function tickableKeys<T extends BulkRow, K>(shown: readonly T[], keyOf: (row: T) => K): K[] {
  return shown.filter(isTickable).map(keyOf);
}

/**
 * The ticks that are still good once the list is read again: a row the
 * filters left out, or one published or deleted elsewhere, is no longer
 * there to act on.
 */
export function ticksAfterReload<T extends BulkRow, K>(
  ticked: ReadonlySet<K>,
  shown: readonly T[],
  keyOf: (row: T) => K,
): Set<K> {
  const tickable = new Set(tickableKeys(shown, keyOf));

  return new Set([...ticked].filter((key) => tickable.has(key)));
}

/** Whether the header's checkbox is on: every row that can be ticked is, and there is at least one. */
export function allTicked<T extends BulkRow, K>(
  ticked: ReadonlySet<K>,
  shown: readonly T[],
  keyOf: (row: T) => K,
): boolean {
  const keys = tickableKeys(shown, keyOf);

  return keys.length > 0 && keys.every((key) => ticked.has(key));
}

/** The header's checkbox pressed: every row that can be ticked, or none when they all were. */
export function toggleAll<T extends BulkRow, K>(
  ticked: ReadonlySet<K>,
  shown: readonly T[],
  keyOf: (row: T) => K,
): Set<K> {
  return allTicked(ticked, shown, keyOf) ? new Set() : new Set(tickableKeys(shown, keyOf));
}

/** One row's checkbox pressed. */
export function toggleTick<K>(ticked: ReadonlySet<K>, key: K): Set<K> {
  const next = new Set(ticked);

  if (next.has(key)) next.delete(key);
  else next.add(key);

  return next;
}

/** The ticked rows, in the order the list shows them. */
export function tickedRows<T extends BulkRow, K>(
  ticked: ReadonlySet<K>,
  shown: readonly T[],
  keyOf: (row: T) => K,
): T[] {
  return shown.filter((row) => isTickable(row) && ticked.has(keyOf(row)));
}

/**
 * Publishes `targets` through the list's まとめて公開 request (#321): `send`
 * posts the keys of up to `BULK_PUBLISH_LIMIT` rows and answers what became
 * of each (bulk-publish-answer.ts). More rows than that go as several
 * requests, each waiting for the one before.
 *
 * A row the worker refused, or one it let through that then failed, is
 * skipped and the run goes on. A row it stopped at - gone, or the public
 * JSON not written at all - ends the run there, and so does a request that
 * failed as a whole (the network, a 5xx): its first row is the one stopped
 * at. The rows after it are not tried. Nor are the rows of later requests
 * once one answers that the public JSON is `behind` its rows.
 * `onProgress` is told how many rows have been answered, stopped row aside,
 * after each request. `abandoned` is asked before each request: once it says
 * so - the page was left - no more is sent, and the rows count as untried.
 */
export async function publishAll<T, K>(
  targets: readonly T[],
  keyOf: (row: T) => K,
  send: (keys: K[]) => Promise<BulkPublishAnswer<K>>,
  onProgress?: (done: number) => void,
  abandoned?: () => boolean,
): Promise<BulkPublishOutcome<T>> {
  const outcome: BulkPublishOutcome<T> = {
    total: targets.length,
    published: 0,
    alreadyPublished: 0,
    skipped: [],
    stopped: null,
  };

  for (let start = 0; start < targets.length; start += BULK_PUBLISH_LIMIT) {
    if (abandoned?.() === true) break;

    const chunk = targets.slice(start, start + BULK_PUBLISH_LIMIT);
    let answer: BulkPublishAnswer<K>;

    try {
      answer = await send(chunk.map(keyOf));
    } catch (error) {
      outcome.stopped = { row: chunk[0]!, reason: error instanceof Error ? error.message : String(error) };
      break;
    }

    const byKey = new Map(chunk.map((row) => [keyOf(row), row] as const));
    const answered = new Set<K>();
    let unexpected = false;

    // A row the answer leaves out was not tried. An answer naming a key that
    // was not sent, or one key twice, is not what the worker answers: the
    // rows it names are counted once, and the run ends there.
    for (const { key, result, error } of answer.rows) {
      const row = byKey.get(key);
      const reason = error ?? '';

      if (row === undefined || answered.has(key)) {
        unexpected = true;
        continue;
      }

      answered.add(key);
      if (result === 'published') outcome.published++;
      else if (result === 'already_published') outcome.alreadyPublished++;
      else if (result === 'stopped') outcome.stopped = { row, reason };
      else outcome.skipped.push({ row, reason });
    }

    onProgress?.(outcome.published + outcome.alreadyPublished + outcome.skipped.length);

    if (outcome.stopped !== null || answer.behind || unexpected || answered.size < chunk.length) break;
  }

  return outcome;
}

/** What the panel a run leaves says. */
export interface OutcomeSummary<T> {
  heading: string;
  published: number;
  failed: number;
  alreadyPublished: number;
  /** The rows after the one a run stopped at, which it did not try: 0 for a run that tried every row. */
  untried: number;
  /** The rows that failed, in the order they were tried, the row the run stopped at last. */
  failedRows: BulkPublishSkip<T>[];
}

/**
 * The panel under the list after a run. A row the check refused and the row
 * the run stopped at are both 失敗; the rows after that one were not tried,
 * so they are 未処理 and stay ticked for the next press.
 */
export function outcomeSummary<T>(outcome: BulkPublishOutcome<T>): OutcomeSummary<T> {
  const failedRows = outcome.stopped === null ? outcome.skipped : [...outcome.skipped, outcome.stopped];

  return {
    heading: BULK_TEXT.heading(outcome.total, outcome.published),
    published: outcome.published,
    failed: failedRows.length,
    alreadyPublished: outcome.alreadyPublished,
    untried: outcome.total - outcome.published - outcome.alreadyPublished - failedRows.length,
    failedRows,
  };
}

/** The words the owner chose for the bar under the list, its confirmation and the panel a run leaves (#285). */
export const BULK_TEXT = {
  selectAll: 'すべて選択',
  select: '選択',
  ticked: (count: number) => `${count} 件を選択中`,
  publish: 'まとめて公開',
  clear: '選択を解除',
  progress: (done: number, total: number) => `公開処理中… ${done} / ${total} 件`,
  confirmHead: (count: number) => `${count} 件を公開しますか`,
  confirm: '公開',
  cancel: 'キャンセル',
  heading: (total: number, published: number) => `${total} 件中 ${published} 件を公開しました`,
  published: (count: number) => `公開 ${count} 件`,
  failed: (count: number) => `失敗 ${count} 件`,
  alreadyPublished: (count: number) => `公開済み ${count} 件`,
  untried: (count: number) => `未処理 ${count} 件`,
  failedRows: '公開に失敗した行',
  close: '閉じる',
} as const;
