/**
 * 収集の失敗 (#144's task 13) - `GET`/`POST /admin/api/collect-tasks/...`
 * (added alongside this screen).
 */

import { rankOf, type SortColumns, type SortState } from './table-sort';

export interface CollectTask {
  kind: string;
  targetId: string;
  state: string;
  attempts: number;
  nextAttemptAt: string | null;
  updatedAt: string;
  checkedAt: string | null;
  displayName: string | null;
  isChannelFailure: boolean;
}

const KIND_LABEL: Record<string, string> = {
  channel_stats: 'チャンネル統計',
  video_discover: '動画の一覧取得',
  video_update: '動画の更新',
  chat_replay: 'チャット',
};

/** The kind's Japanese name, or the raw value for a kind this screen does not know about (schema grew, screen has not caught up). */
export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind;
}

/** What to show for the failing row itself - its channel/video name when the worker's join found one, the bare id otherwise. */
export function targetLabel(task: CollectTask): string {
  return task.displayName ?? task.targetId;
}

const kindRank = rankOf(Object.keys(KIND_LABEL));

export type CollectSortKey = 'kind' | 'target' | 'attempts' | 'updatedAt';

/** The table's columns that sort (#322). 種別 sorts by the order the kinds are named in above. */
export const COLLECT_COLUMNS: SortColumns<CollectTask, CollectSortKey> = {
  kind: { value: (t) => kindRank(t.kind) },
  target: { value: (t) => targetLabel(t), text: true },
  attempts: { value: (t) => t.attempts },
  updatedAt: { value: (t) => t.updatedAt },
};

/** Where the table starts: on the column the rows are read in by, so they stay as they came until a heading is pressed. */
export const COLLECT_SORT: SortState<CollectSortKey> = { key: 'updatedAt', dir: 'desc' };
