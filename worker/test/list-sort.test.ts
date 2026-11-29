import { rankSql, readListSort } from '../src/lib/list-sort';

const KEYS = ['title', 'publishedAt'] as const;
const FALLBACK = { key: 'publishedAt', dir: 'desc' } as const;

describe('readListSort', () => {
  test('keeps the fallback when neither is given', () => {
    expect(readListSort(null, null, KEYS, FALLBACK)).toEqual(FALLBACK);
  });

  test('sorts ascending when only sort is given', () => {
    expect(readListSort('title', null, KEYS, FALLBACK)).toEqual({ key: 'title', dir: 'asc' });
  });

  test("turns the fallback's column when only dir is given", () => {
    expect(readListSort(null, 'asc', KEYS, FALLBACK)).toEqual({ key: 'publishedAt', dir: 'asc' });
  });

  test('takes both when both are allowed', () => {
    expect(readListSort('title', 'desc', KEYS, FALLBACK)).toEqual({ key: 'title', dir: 'desc' });
  });

  test.each([
    ['published_at', null],
    ['title, video_id', null],
    ['', null],
    ['title', 'ASC'],
    ['title', ''],
    [null, 'up'],
  ])('refuses sort %j with dir %j with 400', async (sort, dir) => {
    const read = readListSort(sort, dir, KEYS, FALLBACK);

    expect('error' in read).toBe(true);
    if ('error' in read) {
      expect(read.error.status).toBe(400);
      expect(await read.error.json()).toEqual(expect.objectContaining({ error: '読み込みに失敗しました' }));
    }
  });
});

describe('rankSql', () => {
  test('ranks each value by its place, and any other value after them', () => {
    expect(rankSql('type', ['video', 'shorts'])).toBe("CASE type WHEN 'video' THEN 0 WHEN 'shorts' THEN 1 ELSE 2 END");
  });

  test('doubles a quote inside a value, so it stays a string', () => {
    expect(rankSql('kind', ["it's"])).toBe("CASE kind WHEN 'it''s' THEN 0 ELSE 1 END");
  });
});
