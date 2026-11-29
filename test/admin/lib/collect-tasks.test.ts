import { COLLECT_COLUMNS, COLLECT_SORT, kindLabel, targetLabel, type CollectTask } from '@/admin/lib/collect-tasks';
import { sortRows } from '@/admin/lib/table-sort';

function task(overrides: Partial<CollectTask> = {}): CollectTask {
  return {
    kind: 'channel_stats',
    targetId: 'UCaaa',
    state: 'failed',
    attempts: 3,
    nextAttemptAt: null,
    updatedAt: '2026-09-19T00:00:00Z',
    checkedAt: null,
    displayName: null,
    isChannelFailure: true,
    ...overrides,
  };
}

describe('kindLabel', () => {
  test.each([
    ['channel_stats', 'チャンネル統計'],
    ['video_discover', '動画の一覧取得'],
    ['video_update', '動画の更新'],
    ['chat_replay', 'チャット'],
  ])('labels %s as %s', (kind, label) => {
    expect(kindLabel(kind)).toEqual(label);
  });

  test('falls back to the raw value for an unknown kind', () => {
    expect(kindLabel('future_kind')).toEqual('future_kind');
  });
});

describe('targetLabel', () => {
  test('prefers the worker-joined display name', () => {
    expect(targetLabel(task({ displayName: 'ケープペンギン', targetId: 'UCaaa' }))).toEqual('ケープペンギン');
  });

  test('falls back to the bare target id when there is no display name', () => {
    expect(targetLabel(task({ displayName: null, targetId: 'vidGhost' }))).toEqual('vidGhost');
  });
});

describe('COLLECT_COLUMNS', () => {
  const row = (targetId: string, fields: Partial<CollectTask> = {}): CollectTask => task({ targetId, ...fields });
  const ids = (tasks: CollectTask[]): string[] => tasks.map((t) => t.targetId);

  test('starts in the order the worker answers: last updated first', () => {
    const tasks = [
      row('new', { updatedAt: '2026-09-19T00:00:00Z' }),
      row('old', { updatedAt: '2026-09-18T00:00:00Z' }),
    ];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, COLLECT_SORT))).toEqual(['new', 'old']);
  });

  test('sorts the kind by the order the kinds are named in, an unknown kind last', () => {
    const tasks = [row('a', { kind: 'chat_replay' }), row('b', { kind: 'future_kind' }), row('c')];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'kind', dir: 'asc' }))).toEqual(['c', 'a', 'b']);
    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'kind', dir: 'desc' }))).toEqual(['a', 'c', 'b']);
  });

  test('sorts the target by the name the table shows, and the attempts as a number', () => {
    const tasks = [row('UCzzz', { displayName: 'あ', attempts: 10 }), row('UCaaa', { displayName: 'い', attempts: 9 })];

    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'target', dir: 'asc' }))).toEqual(['UCzzz', 'UCaaa']);
    expect(ids(sortRows(tasks, COLLECT_COLUMNS, { key: 'attempts', dir: 'asc' }))).toEqual(['UCaaa', 'UCzzz']);
  });
});
