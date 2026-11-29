import { ref } from 'vue';

import {
  ariaSort,
  compareValues,
  nextSort,
  rankOf,
  sortRows,
  useTableSort,
  type SortColumns,
} from '@/admin/lib/table-sort';

describe('nextSort', () => {
  it('turns the column already sorted the other way', () => {
    expect(nextSort({ key: 'date', dir: 'asc' }, 'date')).toEqual({ key: 'date', dir: 'desc' });
    expect(nextSort({ key: 'date', dir: 'desc' }, 'date')).toEqual({ key: 'date', dir: 'asc' });
  });

  it('starts another column ascending, whichever way the last one went', () => {
    expect(nextSort({ key: 'date', dir: 'desc' }, 'title')).toEqual({ key: 'title', dir: 'asc' });
    expect(nextSort({ key: 'date', dir: 'asc' }, 'title')).toEqual({ key: 'title', dir: 'asc' });
  });
});

describe('ariaSort', () => {
  it('names the way the sorted column goes', () => {
    expect(ariaSort({ key: 'date', dir: 'asc' }, 'date')).toBe('ascending');
    expect(ariaSort({ key: 'date', dir: 'desc' }, 'date')).toBe('descending');
  });

  it('says nothing for a column the table is not sorted by', () => {
    expect(ariaSort({ key: 'date', dir: 'asc' }, 'title')).toBeUndefined();
  });
});

describe('compareValues', () => {
  it('orders numbers by size, not as text', () => {
    expect(compareValues(9, 10, 'asc')).toBeLessThan(0);
    expect(compareValues(9, 10, 'desc')).toBeGreaterThan(0);
  });

  it('orders dates of mixed precision as text: a month before the days in it', () => {
    expect(compareValues('2024-05', '2024-05-01', 'asc')).toBeLessThan(0);
    expect(compareValues('2024-04-30', '2024-05', 'asc')).toBeLessThan(0);
    expect(compareValues('2024-05', '2024-05-01', 'desc')).toBeGreaterThan(0);
  });

  it('puts an empty value last in either direction', () => {
    for (const empty of [null, '']) {
      expect(compareValues(empty, 'a', 'asc')).toBeGreaterThan(0);
      expect(compareValues(empty, 'a', 'desc')).toBeGreaterThan(0);
      expect(compareValues(3, empty, 'asc')).toBeLessThan(0);
      expect(compareValues(3, empty, 'desc')).toBeLessThan(0);
    }
  });

  it('calls two empty values equal', () => {
    expect(compareValues(null, '', 'asc')).toBe(0);
    expect(compareValues(null, null, 'desc')).toBe(0);
  });

  it('compares text by code point unless told to read it as words', () => {
    expect(compareValues('B', 'a', 'asc')).toBeLessThan(0);
    expect(compareValues('B', 'a', 'asc', true)).toBeGreaterThan(0);
  });

  it('reads the numbers inside words by size', () => {
    expect(compareValues('第9回', '第10回', 'asc', true)).toBeLessThan(0);
  });

  it('reads hiragana and katakana of the same word as equal', () => {
    expect(compareValues('けもV', 'ケモV', 'asc', true)).toBe(0);
  });
});

describe('rankOf', () => {
  it('ranks a value by its place in the list', () => {
    const rank = rankOf(['draft', 'published', 'withdrawn']);

    expect(rank('draft')).toBe(0);
    expect(rank('withdrawn')).toBe(2);
  });

  it('gives a value the list does not hold no rank, so it goes last', () => {
    expect(rankOf(['draft'])('unknown')).toBeNull();
    expect(rankOf(['draft'])(null)).toBeNull();
  });
});

interface Row {
  id: number;
  title: string;
  count: number | null;
}

const columns: SortColumns<Row, 'title' | 'count'> = {
  title: { value: (r) => r.title, text: true },
  count: { value: (r) => r.count },
};

const rows: Row[] = [
  { id: 1, title: 'b', count: 2 },
  { id: 2, title: 'a', count: null },
  { id: 3, title: 'c', count: 2 },
  { id: 4, title: 'a', count: 1 },
];

const ids = (list: Row[]): number[] => list.map((r) => r.id);

describe('sortRows', () => {
  it('sorts by the column, keeping the order rows came in for equal values', () => {
    expect(ids(sortRows(rows, columns, { key: 'title', dir: 'asc' }))).toEqual([2, 4, 1, 3]);
  });

  it('keeps the order rows came in for equal values when descending too', () => {
    expect(ids(sortRows(rows, columns, { key: 'title', dir: 'desc' }))).toEqual([3, 1, 2, 4]);
    expect(ids(sortRows(rows, columns, { key: 'count', dir: 'desc' }))).toEqual([1, 3, 4, 2]);
  });

  it('puts the empty value last in both directions', () => {
    expect(ids(sortRows(rows, columns, { key: 'count', dir: 'asc' }))).toEqual([4, 1, 3, 2]);
    expect(ids(sortRows(rows, columns, { key: 'count', dir: 'desc' })).at(-1)).toBe(2);
  });

  it('leaves the rows it was given as they were', () => {
    const given = [...rows];

    sortRows(given, columns, { key: 'title', dir: 'asc' });
    expect(ids(given)).toEqual([1, 2, 3, 4]);
  });
});

describe('useTableSort', () => {
  test('starts on the sort given, and sorts the rows again when a heading is pressed', () => {
    const list = ref<Row[]>(rows);
    const { sort, sorted, sortBy } = useTableSort(() => list.value, columns, { key: 'title', dir: 'asc' });

    expect(ids(sorted.value)).toEqual([2, 4, 1, 3]);

    sortBy('title');
    expect(sort.value).toEqual({ key: 'title', dir: 'desc' });
    expect(ids(sorted.value)).toEqual([3, 1, 2, 4]);
  });

  test('follows the rows and the columns when they are read again', () => {
    const list = ref<Row[]>(rows.slice(0, 2));
    const descending = ref(false);
    const { sorted } = useTableSort(
      () => list.value,
      () => ({ ...columns, count: { value: (r: Row) => (descending.value && r.count !== null ? -r.count : r.count) } }),
      { key: 'count', dir: 'asc' },
    );

    expect(ids(sorted.value)).toEqual([1, 2]);

    list.value = rows;
    expect(ids(sorted.value)).toEqual([4, 1, 3, 2]);

    descending.value = true;
    expect(ids(sorted.value)).toEqual([1, 3, 4, 2]);
  });
});
