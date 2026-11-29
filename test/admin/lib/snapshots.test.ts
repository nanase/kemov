import {
  DAY_COLUMNS,
  DAY_SORT,
  defaultDayRange,
  jstClock,
  snapshotsQuery,
  TICK_COLUMNS,
  TICK_SORT,
  todayJst,
  type SnapshotTick,
} from '@/admin/lib/snapshots';
import { sortRows } from '@/admin/lib/table-sort';

describe('todayJst', () => {
  test('reads the Japan-time date off the given clock', () => {
    expect(todayJst(new Date('2026-09-14T02:00:00Z'))).toEqual('2026-09-14');
  });

  test('rolls forward once +9 hours crosses midnight', () => {
    expect(todayJst(new Date('2026-09-14T15:30:00Z'))).toEqual('2026-09-15');
  });
});

describe('defaultDayRange', () => {
  test('spans 13 days ending on today, in Japan time', () => {
    expect(defaultDayRange('2026-09-19')).toEqual({ from: '2026-09-07', to: '2026-09-19' });
  });

  test('crosses a month boundary correctly', () => {
    expect(defaultDayRange('2026-10-03')).toEqual({ from: '2026-09-21', to: '2026-10-03' });
  });
});

describe('snapshotsQuery', () => {
  test('always carries from/to', () => {
    expect(snapshotsQuery(null, '2026-09-01', '2026-09-13')).toEqual('?from=2026-09-01&to=2026-09-13');
  });

  test('adds channelId when given', () => {
    expect(snapshotsQuery('UCaaa', '2026-09-01', '2026-09-13')).toEqual(
      '?from=2026-09-01&to=2026-09-13&channelId=UCaaa',
    );
  });
});

describe('jstClock', () => {
  test('formats a UTC instant as its Japan-time clock reading', () => {
    expect(jstClock('2026-09-14T02:00:00Z')).toEqual('2026-09-14 11:00');
  });

  // 2026-09-14T15:30:00Z + 9h crosses into the next Japan-time date.
  test('rolls the date forward when +9 hours crosses midnight', () => {
    expect(jstClock('2026-09-14T15:30:00Z')).toEqual('2026-09-15 00:30');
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
