import { computed, ref, type ComputedRef, type Ref } from 'vue';

/**
 * Sorting a list by one of its columns, pressed in the column's heading (#322).
 * The sort is a view over the rows read: the rows, the selection and the ticks
 * are kept by key elsewhere and never see the order shown.
 *
 * A table starts sorted by the column its rows already come in, so there is no
 * unsorted state to go back to: pressing a heading only turns that column the
 * other way, or starts another one ascending.
 */

export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

/** A value to sort by. Null and '' are empty, and go last whichever way the column is turned. */
export type SortValue = string | number | null;

export interface SortColumn<T> {
  value: (row: T) => SortValue;
  /** Read the text as words (kana, case and the numbers in it), not by code point - titles, not dates or ids. */
  text?: boolean;
}

export type SortColumns<T, K extends string> = Record<K, SortColumn<T>>;

// 'accent' tells kana with and without dakuten apart, but not hiragana from
// katakana or upper case from lower: those sort as one word.
const words = new Intl.Collator('ja', { numeric: true, sensitivity: 'accent' });

/** The sort after `key`'s heading is pressed. */
export function nextSort<K extends string>(current: SortState<K>, key: K): SortState<K> {
  if (current.key !== key) return { key, dir: 'asc' };

  return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
}

/** `aria-sort` for `key`'s heading: only the column sorted by has one. */
export function ariaSort(state: SortState, key: string): 'ascending' | 'descending' | undefined {
  if (state.key !== key) return undefined;

  return state.dir === 'asc' ? 'ascending' : 'descending';
}

function isEmpty(value: SortValue): value is null | '' {
  return value === null || value === '';
}

/**
 * Compares two values for `dir`. An empty value goes after every other in both
 * directions. Text that is not read as words is compared by code point, which
 * keeps a month-only date (`2024-05`) before the days in it (`2024-05-01`), as
 * SQLite orders the same text.
 */
export function compareValues(a: SortValue, b: SortValue, dir: SortDir, text = false): number {
  if (isEmpty(a) || isEmpty(b)) return Number(isEmpty(a)) - Number(isEmpty(b));

  let order: number;

  if (typeof a === 'number' && typeof b === 'number') order = a - b;
  else if (text) order = words.compare(String(a), String(b));
  else order = String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;

  return dir === 'asc' ? order : -order;
}

/**
 * A column of kinds (a status, a kind of event) sorts by the order the kinds
 * are defined in, not by their labels. A value the
 * list does not hold has no rank and goes last.
 */
export function rankOf(order: readonly string[]): (value: string | null) => number | null {
  return (value) => {
    const index = value === null ? -1 : order.indexOf(value);

    return index === -1 ? null : index;
  };
}

/** The rows in `state`'s order. Rows with equal values keep the order they came in, in both directions. */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  columns: SortColumns<T, K>,
  state: SortState<K>,
): T[] {
  const column = columns[state.key];
  const keyed = rows.map((row, index) => ({ row, index, value: column.value(row) }));

  keyed.sort((a, b) => compareValues(a.value, b.value, state.dir, column.text) || a.index - b.index);

  return keyed.map((k) => k.row);
}

/**
 * A table's sort for the rows `rows` answers, sorted on the screen: the
 * heading's state, the rows in its order, and what a heading's press does.
 * `columns` can be a getter, for columns that read other data (the members'
 * order, the events' titles).
 */
export function useTableSort<T, K extends string>(
  rows: () => readonly T[],
  columns: SortColumns<T, K> | (() => SortColumns<T, K>),
  initial: SortState<K>,
): { sort: Ref<SortState<K>>; sorted: ComputedRef<T[]>; sortBy: (key: K) => void } {
  const sort = ref(initial) as Ref<SortState<K>>;
  const sorted = computed(() => sortRows(rows(), typeof columns === 'function' ? columns() : columns, sort.value));

  function sortBy(key: K): void {
    sort.value = nextSort(sort.value, key);
  }

  return { sort, sorted, sortBy };
}
