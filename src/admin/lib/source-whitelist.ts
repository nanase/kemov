import { AdminApiError } from './api';
import { jstClock } from './snapshots';
import type { SortColumns, SortState } from './table-sort';

/**
 * Pure logic for the 出典ホワイトリスト screen (#175) - what `GET /admin/api/
 * source-whitelist` answers with, the path a row's own routes live at, and how
 * a failed add is worded. Kept apart from SourceWhitelistPage.vue so it can be
 * tested without touching the DOM, the same split lib/members.ts uses.
 */

/** `present()` in `worker/src/admin/source-whitelist.ts`. */
export interface SourceWhitelistEntry {
  prefix: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `/source-whitelist/<prefix>`, the prefix percent-encoded into one path segment as the worker's router reads it. */
export function entryPath(prefix: string): string {
  return `/source-whitelist/${encodeURIComponent(prefix)}`;
}

/**
 * The Japan-time day an entry was added, without the time of day: the 13
 * entries migration 0008 seeded carry the day they were decided, and the hour
 * that day is not known, so showing one would state a time nobody recorded.
 */
export function addedOn(instant: string): string {
  return jstClock(instant).slice(0, 10);
}

/** What an input's text saves as: the worker refuses an empty `note`, and a note of only spaces says nothing either. */
export function noteFromInput(text: string): string | null {
  const trimmed = text.trim();

  return trimmed === '' ? null : trimmed;
}

/** Whether `draft` differs from what the row already saves. */
export function noteChanged(entry: SourceWhitelistEntry, draft: string): boolean {
  return noteFromInput(draft) !== entry.note;
}

/** The line shown above the add form when an add fails: the worker's own sentence, as every other screen's save errors show (#291). */
export function addErrorMessage(error: unknown): string {
  return error instanceof AdminApiError ? error.message : String(error);
}

/**
 * The toast after an entry is added or removed. The entry is saved either
 * way; `timelineCurrent` is the worker's answer to whether あしあと's public
 * JSON was written again to judge its sources by the list as it now is (#282).
 */
export function savedToast(done: string, timelineCurrent: boolean): string {
  return timelineCurrent ? done : '本番の年表への反映に失敗しました';
}

export type WhitelistSortKey = 'prefix' | 'note' | 'createdAt';

/**
 * The table's columns that sort (#322). メモ sorts by the note as saved, not
 * the text being typed into it, so a row does not move while it is typed in;
 * an entry with none goes last both ways.
 */
export const WHITELIST_COLUMNS: SortColumns<SourceWhitelistEntry, WhitelistSortKey> = {
  prefix: { value: (e) => e.prefix },
  note: { value: (e) => e.note, text: true },
  createdAt: { value: (e) => e.createdAt },
};

/** Where the table starts: on the column the rows are read in by, so they stay as they came until a heading is pressed. */
export const WHITELIST_SORT: SortState<WhitelistSortKey> = { key: 'createdAt', dir: 'asc' };
