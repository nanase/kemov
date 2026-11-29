import { COLLECT_COLUMNS, COLLECT_SORT, type CollectTask } from '@/admin/lib/collect-tasks';
import { PUBLICATION_COLUMNS, PUBLICATION_SORT, revisionsQuery, type Publication } from '@/admin/lib/revisions';
import { DAY_COLUMNS, DAY_SORT, TICK_COLUMNS, TICK_SORT, type SnapshotTick } from '@/admin/lib/snapshots';
import { WHITELIST_COLUMNS, WHITELIST_SORT, type SourceWhitelistEntry } from '@/admin/lib/source-whitelist';
import { sortRows } from '@/admin/lib/table-sort';
import { videosQuery } from '@/admin/lib/videos';

// The columns each list sorts by (#322), for the screens whose own lib has no
// more than the one table: あしあと's and 登録者数の節目's are beside their
// other tests.

describe('COLLECT_COLUMNS', () => {
  const task = (targetId: string, fields: Partial<CollectTask> = {}): CollectTask => ({
    kind: 'channel_stats',
    targetId,
    state: 'failed',
    attempts: 3,
    nextAttemptAt: null,
    updatedAt: '2026-09-19T00:00:00Z',
    checkedAt: null,
    displayName: null,
    isChannelFailure: false,
    ...fields,
  });
  const ids = (tasks: CollectTask[]): string[] => tasks.map((t) => t.targetId);

  test('starts in the order the worker answers: last updated first', () => {
    const tasks = [
      task('new', { updatedAt: '2026-09-19T00:00:00Z' }),
      task('old', { updatedAt: '2026-09-18T00:00:00Z' }),
    ];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, COLLECT_SORT))).toEqual(['new', 'old']);
  });

  test('sorts the kind by the order the kinds are named in, an unknown kind last', () => {
    const tasks = [task('a', { kind: 'chat_replay' }), task('b', { kind: 'future_kind' }), task('c')];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'kind', dir: 'asc' }))).toEqual(['c', 'a', 'b']);
    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'kind', dir: 'desc' }))).toEqual(['a', 'c', 'b']);
  });

  test('sorts the target by the name the table shows, and the attempts as a number', () => {
    const tasks = [
      task('UCzzz', { displayName: 'あ', attempts: 10 }),
      task('UCaaa', { displayName: 'い', attempts: 9 }),
    ];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'target', dir: 'asc' }))).toEqual(['UCzzz', 'UCaaa']);
    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'attempts', dir: 'asc' }))).toEqual(['UCaaa', 'UCzzz']);
  });
});

describe('DAY_COLUMNS and TICK_COLUMNS', () => {
  test('start the days newest first, as the screen has always shown them', () => {
    const days = [
      { date: '2026-09-13', ticks: 144, excluded: 0 },
      { date: '2026-09-14', ticks: 140, excluded: 2 },
    ];

    expect(sortRows(days, DAY_COLUMNS, DAY_SORT).map((d) => d.date)).toEqual(['2026-09-14', '2026-09-13']);
    expect(sortRows(days, DAY_COLUMNS, { key: 'excluded', dir: 'asc' }).map((d) => d.date)).toEqual([
      '2026-09-13',
      '2026-09-14',
    ]);
  });

  const tick = (fetchedAt: string, fields: Partial<SnapshotTick> = {}): SnapshotTick => ({
    channelId: 'UCaaa',
    fetchedAt,
    subscriberCount: 100,
    viewCount: 1000,
    videoCount: 10,
    excluded: false,
    reason: null,
    ...fields,
  });

  test('put a tick with no subscriber count last both ways', () => {
    const ticks = [tick('a', { subscriberCount: null }), tick('b', { subscriberCount: 200 }), tick('c')];
    const order = (dir: 'asc' | 'desc'): string[] =>
      sortRows(ticks, TICK_COLUMNS, { key: 'subscribers', dir }).map((t) => t.fetchedAt);

    expect(order('asc')).toEqual(['c', 'b', 'a']);
    expect(order('desc')).toEqual(['b', 'c', 'a']);
  });

  test('start the ticks newest first, and put the excluded ones after the counted ones ascending', () => {
    const ticks = [tick('2026-09-14T00:00:00Z', { excluded: true }), tick('2026-09-14T00:10:00Z')];

    expect(sortRows(ticks, TICK_COLUMNS, TICK_SORT).map((t) => t.fetchedAt)).toEqual([
      '2026-09-14T00:10:00Z',
      '2026-09-14T00:00:00Z',
    ]);
    expect(sortRows(ticks, TICK_COLUMNS, { key: 'excluded', dir: 'asc' }).map((t) => t.excluded)).toEqual([
      false,
      true,
    ]);
  });
});

describe('WHITELIST_COLUMNS', () => {
  const entry = (prefix: string, note: string | null, createdAt: string): SourceWhitelistEntry => ({
    prefix,
    note,
    createdAt,
    updatedAt: createdAt,
  });
  const entries = [
    entry('https://b.example/', 'い', '2026-09-02T00:00:00Z'),
    entry('https://a.example/', null, '2026-09-01T00:00:00Z'),
    entry('https://c.example/', 'あ', '2026-09-03T00:00:00Z'),
  ];
  const prefixes = (list: SourceWhitelistEntry[]): string[] => list.map((e) => e.prefix);

  test('starts in the order the entries were added', () => {
    expect(prefixes(sortRows(entries, WHITELIST_COLUMNS, WHITELIST_SORT))).toEqual([
      'https://a.example/',
      'https://b.example/',
      'https://c.example/',
    ]);
  });

  test('sorts the note as saved, an entry with none last both ways', () => {
    expect(prefixes(sortRows(entries, WHITELIST_COLUMNS, { key: 'note', dir: 'asc' }))).toEqual([
      'https://c.example/',
      'https://b.example/',
      'https://a.example/',
    ]);
    expect(prefixes(sortRows(entries, WHITELIST_COLUMNS, { key: 'note', dir: 'desc' }))).toEqual([
      'https://b.example/',
      'https://c.example/',
      'https://a.example/',
    ]);
  });
});

describe('revisionsQuery with a sort', () => {
  const none = { entity: null, action: null, from: null, to: null };

  test("leaves the sort out while it is the worker's own, newest first", () => {
    expect(revisionsQuery(none, { key: 'createdAt', dir: 'desc' })).toEqual('');
  });

  test('names the sort and its direction otherwise, beside the filters', () => {
    expect(revisionsQuery(none, { key: 'createdAt', dir: 'asc' })).toEqual('?sort=createdAt&dir=asc');
    expect(revisionsQuery({ ...none, entity: 'channel' }, { key: 'entity', dir: 'desc' })).toEqual(
      '?entity=channel&sort=entity&dir=desc',
    );
  });
});

describe('PUBLICATION_COLUMNS', () => {
  const publication = (publicationId: number, fields: Partial<Publication> = {}): Publication => ({
    publicationId,
    target: 'footprints',
    lastRevisionId: 1,
    objectKey: 'footprints.json',
    byteLength: 100,
    publishedAt: `2026-09-1${publicationId}T00:00:00Z`,
    ...fields,
  });
  const ids = (list: Publication[]): number[] => list.map((p) => p.publicationId);

  test('starts newest first, as the worker answers', () => {
    expect(ids(sortRows([publication(2), publication(1)], PUBLICATION_COLUMNS, PUBLICATION_SORT))).toEqual([2, 1]);
  });

  test('sorts the size as a number and the target by the order the targets are named in', () => {
    const list = [
      publication(1, { byteLength: 1000, target: 'subscriber_milestones' }),
      publication(2, { byteLength: 999, target: 'footprints' }),
    ];

    expect(ids(sortRows(list, PUBLICATION_COLUMNS, { key: 'size', dir: 'asc' }))).toEqual([2, 1]);
    expect(ids(sortRows(list, PUBLICATION_COLUMNS, { key: 'target', dir: 'asc' }))).toEqual([2, 1]);
  });
});

describe('videosQuery', () => {
  test("is empty for no title and the worker's own sort, newest first", () => {
    expect(videosQuery('  ')).toEqual('');
    expect(videosQuery('', { key: 'publishedAt', dir: 'desc' })).toEqual('');
  });

  test('names the trimmed title and a sort other than the default', () => {
    expect(videosQuery(' 歌枠 ')).toEqual(`?q=${encodeURIComponent('歌枠')}`);
    expect(videosQuery('', { key: 'publishedAt', dir: 'asc' })).toEqual('?sort=publishedAt&dir=asc');
    expect(videosQuery('a', { key: 'title', dir: 'desc' })).toEqual('?q=a&sort=title&dir=desc');
  });
});
