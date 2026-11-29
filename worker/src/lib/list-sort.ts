import { LOAD_FAILED, refusal, refuse } from './refusal';

/**
 * A list's `sort` and `dir` query parameters (#322), for a list the worker
 * answers only a page of: sorting those rows on the screen would sort that
 * page, not the list. Each is read against the values the list allows, and
 * anything else is refused with 400, so a column name never reaches the SQL.
 */

export type ListDir = 'asc' | 'desc';

export interface ListSort<K extends string> {
  key: K;
  dir: ListDir;
}

const DIRS: readonly ListDir[] = ['asc', 'desc'];

/**
 * The sort asked for, or the 400 for one this list does not allow, as
 * `readEditableBody` answers. `sort` alone sorts ascending; neither leaves
 * the list in `fallback`'s order.
 */
export function readListSort<K extends string>(
  sortParam: string | null,
  dirParam: string | null,
  keys: readonly K[],
  fallback: ListSort<K>,
): ListSort<K> | { error: Response } {
  if (sortParam !== null && !(keys as readonly string[]).includes(sortParam)) {
    return { error: refuse(400, refusal(LOAD_FAILED, `sort must be one of ${keys.join(', ')}`)) };
  }

  if (dirParam !== null && !(DIRS as readonly string[]).includes(dirParam)) {
    return { error: refuse(400, refusal(LOAD_FAILED, `dir must be one of ${DIRS.join(', ')}`)) };
  }

  if (sortParam === null) return dirParam === null ? fallback : { key: fallback.key, dir: dirParam as ListDir };

  return { key: sortParam as K, dir: (dirParam ?? 'asc') as ListDir };
}

/** `CASE <column> WHEN 'a' THEN 0 ...`: a column of kinds sorted by the order they are defined in, any other value after them. */
export function rankSql(column: string, order: readonly string[]): string {
  const whens = order.map((value, index) => `WHEN '${value.replace(/'/g, "''")}' THEN ${index}`).join(' ');

  return `CASE ${column} ${whens} ELSE ${order.length} END`;
}
