/**
 * 版の履歴 (#144's task 13) - `GET /admin/api/revisions[/:id]` and
 * `GET /admin/api/publications` (added alongside this screen).
 */

import { rankOf, type SortColumns, type SortState } from './table-sort';

export interface RevisionListItem {
  revisionId: number;
  entity: string;
  entityKey: string;
  action: string;
  createdVia: string;
  createdAt: string;
}

export interface Revision extends RevisionListItem {
  body: Record<string, unknown> | null;
}

export interface Publication {
  publicationId: number;
  target: string;
  lastRevisionId: number;
  objectKey: string;
  byteLength: number;
  publishedAt: string;
}

const ENTITY_LABEL: Record<string, string> = {
  footprints_event: 'あしあと',
  genet_stream: 'ジェネット配信',
  genet_tune: 'ジェネット楽曲',
  genet_person: 'ジェネット人物',
  channel: 'メンバー',
  video_override: '配信・動画の上書き',
  channel_snapshot_exclusion: '統計の除外',
  subscriber_milestone: '登録者数の節目',
};

const ACTION_LABEL: Record<string, string> = {
  import: '取り込み',
  publish: '公開',
  withdraw: '取り下げ',
  save: '保存',
  delete: '削除',
};

const TARGET_LABEL: Record<string, string> = {
  footprints: 'あしあと',
  genet_music: 'ジェネット楽曲一覧',
  subscriber_milestones: '登録者数の節目',
};

export const ENTITIES = Object.keys(ENTITY_LABEL);
export const ACTIONS = Object.keys(ACTION_LABEL);

export function entityLabel(entity: string): string {
  return ENTITY_LABEL[entity] ?? entity;
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action;
}

export function targetLabel(target: string): string {
  return TARGET_LABEL[target] ?? target;
}

export interface RevisionFilters {
  entity: string | null;
  action: string | null;
  from: string | null;
  to: string | null;
}

export type RevisionSortKey = 'createdAt' | 'entity' | 'entityKey' | 'action' | 'createdVia';

/**
 * The history is sorted by the worker (#322): it answers a page of the
 * newest rows, and sorting that page on the screen would sort the page, not
 * the history. The heading starts on the date, newest first; the rows then
 * come in the order the history was logged in, which is what the worker
 * answers with no sort named.
 */
export const REVISION_SORT: SortState<RevisionSortKey> = { key: 'createdAt', dir: 'desc' };

/** `sort` is null until a heading is pressed: the history's own order, with no sort named. */
export function revisionsQuery(filters: RevisionFilters, sort: SortState<RevisionSortKey> | null = null): string {
  const params = new URLSearchParams();

  if (filters.entity !== null) params.set('entity', filters.entity);
  if (filters.action !== null) params.set('action', filters.action);
  if (filters.from !== null) params.set('from', filters.from);
  if (filters.to !== null) params.set('to', filters.to);
  if (sort !== null) {
    params.set('sort', sort.key);
    params.set('dir', sort.dir);
  }

  const qs = params.toString();

  return qs === '' ? '' : `?${qs}`;
}

const UNITS = ['B', 'KB', 'MB', 'GB'];

/** `byteLength` for a person to read - one decimal place once it is worth one, none below 10 of a unit. */
export function formatBytes(byteLength: number): string {
  let value = byteLength;
  let unit = 0;

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }

  const text = unit === 0 ? String(value) : value < 10 ? value.toFixed(1) : value.toFixed(0);

  return `${text} ${UNITS[unit]}`;
}

const targetRank = rankOf(Object.keys(TARGET_LABEL));

export type PublicationSortKey = 'publishedAt' | 'target' | 'objectKey' | 'size';

/** 公開の記録's columns (#322), sorted on the screen among the rows read. */
export const PUBLICATION_COLUMNS: SortColumns<Publication, PublicationSortKey> = {
  publishedAt: { value: (p) => p.publishedAt },
  target: { value: (p) => targetRank(p.target) },
  objectKey: { value: (p) => p.objectKey },
  size: { value: (p) => p.byteLength },
};

/** The sort the table starts on (#322): the rows stay as they came until a heading is pressed. */
export const PUBLICATION_SORT: SortState<PublicationSortKey> = { key: 'publishedAt', dir: 'desc' };
