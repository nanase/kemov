import { AdminApiError } from '@/admin/lib/api';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import {
  allTicked,
  outcomeSummary,
  publishAll,
  tickableKeys,
  tickedRows,
  ticksAfterReload,
  toggleAll,
  toggleTick,
} from '@/admin/lib/bulk-publish';
import { BULK_PUBLISH_LIMIT, type BulkPublishAnswer, type BulkRowAnswer } from '@/admin/lib/bulk-publish-answer';

function milestone(milestoneId: number, status: string): SubscriberMilestone {
  return {
    milestoneId,
    channelId: 'UC1',
    datePrecision: 'day',
    reachedDate: '2024-01-30',
    subscriberCount: 20000,
    announcedBy: 'member',
    eventId: null,
    status,
    memo: null,
    createdAt: '2024-02-01 00:00:00',
    updatedAt: '2024-02-01 00:00:00',
    version: 1,
    sources: [],
  };
}

const SOURCES_PROBLEM = '出典が足りません。ホワイトリストの出典か、別のサイトの出典を足してください。';

const keyOf = (m: SubscriberMilestone): number => m.milestoneId;

describe('tickableKeys', () => {
  test('keeps only the drafts, in the order the table shows them', () => {
    const rows = [milestone(3, 'draft'), milestone(1, 'published'), milestone(2, 'draft')];

    expect(tickableKeys(rows, keyOf)).toEqual([3, 2]);
  });

  test('is empty when the table has no draft', () => {
    expect(tickableKeys([milestone(1, 'published')], keyOf)).toEqual([]);
    expect(tickableKeys([], keyOf)).toEqual([]);
  });
});

describe('ticksAfterReload', () => {
  test('drops a row no longer shown, and one published since', () => {
    const shown = [milestone(1, 'draft'), milestone(2, 'published')];

    expect([...ticksAfterReload(new Set([1, 2, 3]), shown, keyOf)]).toEqual([1]);
  });
});

describe('allTicked and toggleAll', () => {
  const shown = [milestone(1, 'draft'), milestone(2, 'published'), milestone(3, 'draft')];

  test('counts only the drafts: a published row has no checkbox', () => {
    expect(allTicked(new Set([1, 3]), shown, keyOf)).toBe(true);
    expect(allTicked(new Set([1]), shown, keyOf)).toBe(false);
  });

  test('is off for a list with nothing to tick', () => {
    expect(allTicked(new Set(), [milestone(2, 'published')], keyOf)).toBe(false);
  });

  test('ticks every draft, and none once they all are', () => {
    expect([...toggleAll(new Set([1]), shown, keyOf)]).toEqual([1, 3]);
    expect([...toggleAll(new Set([1, 3]), shown, keyOf)]).toEqual([]);
  });
});

describe('toggleTick', () => {
  test('adds a key that is not ticked and takes away one that is', () => {
    expect([...toggleTick(new Set([1]), 2)]).toEqual([1, 2]);
    expect([...toggleTick(new Set([1, 2]), 1)]).toEqual([2]);
  });
});

describe('tickedRows', () => {
  test('answers the ticked drafts in the order the table shows them', () => {
    const shown = [milestone(3, 'draft'), milestone(1, 'draft'), milestone(2, 'published')];

    expect(tickedRows(new Set([1, 2, 3]), shown, keyOf).map(keyOf)).toEqual([3, 1]);
  });
});

describe('publishAll (#321)', () => {
  /** A `send` that answers each key with `result` (or `published`), and records what it was sent. */
  function answering(
    results: Record<number, BulkRowAnswer<number>['result']> = {},
    errors: Record<number, string> = {},
  ) {
    const sent: number[][] = [];
    const send = async (keys: number[]): Promise<BulkPublishAnswer<number>> => {
      sent.push(keys);

      const rows: BulkRowAnswer<number>[] = [];

      for (const key of keys) {
        const result = results[key] ?? 'published';

        rows.push(errors[key] === undefined ? { key, result } : { key, result, error: errors[key] });
        if (result === 'stopped') break;
      }

      return { rows, behind: false };
    };

    return { sent, send };
  }

  test('sends every row in one request and counts what each became', async () => {
    const progress: number[] = [];
    const { sent, send } = answering({ 2: 'already_published' });

    const outcome = await publishAll(
      [milestone(3, 'draft'), milestone(2, 'draft'), milestone(1, 'draft')],
      keyOf,
      send,
      (done) => progress.push(done),
    );

    expect(sent).toEqual([[3, 2, 1]]);
    expect(progress).toEqual([3]);
    expect(outcome).toEqual({ total: 3, published: 2, alreadyPublished: 1, skipped: [], stopped: null });
  });

  test('sends more than the limit as several requests, each after the one before', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const { sent, send } = answering();
    const progress: number[] = [];

    const outcome = await publishAll(rows, keyOf, send, (done) => progress.push(done));

    expect(sent.map((keys) => keys.length)).toEqual([BULK_PUBLISH_LIMIT, 1]);
    expect(progress).toEqual([BULK_PUBLISH_LIMIT, BULK_PUBLISH_LIMIT + 1]);
    expect(outcome.published).toBe(BULK_PUBLISH_LIMIT + 1);
  });

  // A refused row and one another screen saved meanwhile are both skipped:
  // the run goes on past them.
  test('skips a refused row and a failed one, with the worker’s words, and goes on', async () => {
    const refused = milestone(2, 'draft');
    const failed = milestone(3, 'draft');
    const { send } = answering({ 2: 'refused', 3: 'failed' }, { 2: SOURCES_PROBLEM, 3: '別の画面' });

    const outcome = await publishAll([milestone(1, 'draft'), refused, failed, milestone(4, 'draft')], keyOf, send);

    expect(outcome).toEqual({
      total: 4,
      published: 2,
      alreadyPublished: 0,
      skipped: [
        { row: refused, reason: SOURCES_PROBLEM },
        { row: failed, reason: '別の画面' },
      ],
      stopped: null,
    });
  });

  test('stops at the row the worker stopped at, leaving the rows after it untried', async () => {
    const stoppedAt = milestone(2, 'draft');
    const { send } = answering({ 2: 'stopped' }, { 2: 'この節目が見つかりません' });

    const outcome = await publishAll([milestone(1, 'draft'), stoppedAt, milestone(3, 'draft')], keyOf, send);

    expect(outcome.published).toBe(1);
    expect(outcome.stopped).toEqual({ row: stoppedAt, reason: 'この節目が見つかりません' });
    expect(outcomeSummary(outcome).untried).toBe(1);
  });

  test('sends no later request after a stop', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const { sent, send } = answering({ 5: 'stopped' }, { 5: 'x' });

    await publishAll(rows, keyOf, send);

    expect(sent).toHaveLength(1);
  });

  test.each([
    ['the network', new AdminApiError(0, '/subscribers/bulk-publish could not be reached: TypeError')],
    ['a 5xx', new AdminApiError(500, null)],
    ['a 400 for a body it could not read', new AdminApiError(400, { error: '処理に失敗しました' })],
    ['anything that is not an answer from the worker', new TypeError('boom')],
  ])('stops at the first row of a request that fails as a whole, from %s', async (_, error) => {
    const first = milestone(1, 'draft');

    const outcome = await publishAll([first, milestone(2, 'draft')], keyOf, () => Promise.reject(error));

    expect(outcome).toEqual({
      total: 2,
      published: 0,
      alreadyPublished: 0,
      skipped: [],
      stopped: { row: first, reason: error.message },
    });
    expect(outcomeSummary(outcome).untried).toBe(1);
  });

  // The page was left mid-run: nothing more is sent.
  test('sends no request once the run is abandoned', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const { sent, send } = answering();
    let left = false;

    const outcome = await publishAll(
      rows,
      keyOf,
      async (keys) => {
        left = true;

        return await send(keys);
      },
      undefined,
      () => left,
    );

    expect(sent).toHaveLength(1);
    expect(outcome.published).toBe(BULK_PUBLISH_LIMIT);
    expect(outcomeSummary(outcome).untried).toBe(1);
  });

  test('sends nothing for a run abandoned before it began', async () => {
    const { sent, send } = answering();

    await publishAll([milestone(1, 'draft')], keyOf, send, undefined, () => true);

    expect(sent).toEqual([]);
  });

  // The public JSON could not be brought up to date with a request's rows:
  // nothing more is sent, as R2 is likely still failing.
  test('sends no later request once an answer says the public JSON is behind', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const sent: number[][] = [];

    const outcome = await publishAll(rows, keyOf, async (keys) => {
      sent.push(keys);

      return { rows: keys.map((key) => ({ key, result: 'failed' as const, error: '反映に失敗' })), behind: true };
    });

    expect(sent).toHaveLength(1);
    expect(outcome.skipped).toHaveLength(BULK_PUBLISH_LIMIT);
    expect(outcomeSummary(outcome).untried).toBe(1);
  });

  test('does not count a row the answer names by a key that was not sent, and ends the run there', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const sent: number[][] = [];

    const outcome = await publishAll(rows, keyOf, async (keys) => {
      sent.push(keys);

      return {
        rows: keys.map((key) => ({ key: String(key) as unknown as number, result: 'published' as const })),
        behind: false,
      };
    });

    expect(sent).toHaveLength(1);
    expect(outcome.published).toBe(0);
    expect(outcomeSummary(outcome).untried).toBe(BULK_PUBLISH_LIMIT + 1);
  });

  test('ends the run at an answer that names a key it was not sent, keeping the rows it counted', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const sent: number[][] = [];

    const outcome = await publishAll(rows, keyOf, async (keys) => {
      sent.push(keys);

      return {
        rows: [...keys.map((key) => ({ key, result: 'published' as const })), { key: 999, result: 'published' }],
        behind: false,
      };
    });

    expect(sent).toHaveLength(1);
    expect(outcome.published).toBe(BULK_PUBLISH_LIMIT);
    expect(outcomeSummary(outcome).untried).toBe(1);
  });

  test('counts a key the answer names twice once, and ends the run there', async () => {
    const rows = Array.from({ length: BULK_PUBLISH_LIMIT + 1 }, (_, index) => milestone(index + 1, 'draft'));
    const sent: number[][] = [];
    const progress: number[] = [];

    const outcome = await publishAll(
      rows,
      keyOf,
      async (keys) => {
        sent.push(keys);

        // The last key left out, the first named twice.
        return {
          rows: [...keys.slice(0, -1), keys[0]!].map((key) => ({ key, result: 'published' as const })),
          behind: false,
        };
      },
      (done) => progress.push(done),
    );

    expect(sent).toHaveLength(1);
    expect(progress).toEqual([BULK_PUBLISH_LIMIT - 1]);
    expect(outcomeSummary(outcome).untried).toBe(2);
  });

  // An answer that leaves rows out without a stop: those rows were not tried.
  test('ends the run at an answer that leaves rows out', async () => {
    const outcome = await publishAll([milestone(1, 'draft'), milestone(2, 'draft')], keyOf, async () => ({
      rows: [{ key: 1, result: 'published' }],
      behind: false,
    }));

    expect(outcome.published).toBe(1);
    expect(outcomeSummary(outcome).untried).toBe(1);
  });
});
describe('outcomeSummary', () => {
  const row = milestone(1, 'draft');
  const stoppedAt = milestone(2, 'draft');

  test('a run that went through every row', () => {
    const outcome = { total: 3, published: 2, alreadyPublished: 1, skipped: [], stopped: null };

    expect(outcomeSummary(outcome)).toEqual({
      heading: '3 件中 2 件を公開しました',
      published: 2,
      failed: 0,
      alreadyPublished: 1,
      untried: 0,
      failedRows: [],
    });
  });

  // The rows after the one it stopped at were not tried: they are 未処理 (#285).
  test('counts the refused row and the row a run stopped at as failed, and the rows after as untried', () => {
    const outcome = {
      total: 5,
      published: 1,
      alreadyPublished: 0,
      skipped: [{ row, reason: 'x' }],
      stopped: { row: stoppedAt, reason: 'y' },
    };

    expect(outcomeSummary(outcome)).toEqual({
      heading: '5 件中 1 件を公開しました',
      published: 1,
      failed: 2,
      alreadyPublished: 0,
      untried: 2,
      failedRows: [
        { row, reason: 'x' },
        { row: stoppedAt, reason: 'y' },
      ],
    });
  });
});
