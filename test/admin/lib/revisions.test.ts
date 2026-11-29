import {
  actionLabel,
  entityLabel,
  formatBytes,
  PUBLICATION_COLUMNS,
  PUBLICATION_SORT,
  revisionsQuery,
  targetLabel,
  type Publication,
} from '@/admin/lib/revisions';
import { sortRows } from '@/admin/lib/table-sort';

describe('entityLabel and actionLabel and targetLabel', () => {
  test('label a known value', () => {
    expect(entityLabel('channel')).toEqual('メンバー');
    expect(actionLabel('publish')).toEqual('公開');
    expect(targetLabel('footprints')).toEqual('あしあと');
  });

  test('fall back to the raw value for an unknown one', () => {
    expect(entityLabel('future_entity')).toEqual('future_entity');
    expect(actionLabel('future_action')).toEqual('future_action');
    expect(targetLabel('future_target')).toEqual('future_target');
  });
});

describe('revisionsQuery', () => {
  test('is empty when every filter is null', () => {
    expect(revisionsQuery({ entity: null, action: null, from: null, to: null })).toEqual('');
  });

  test('carries only the filters that are set', () => {
    expect(revisionsQuery({ entity: 'channel', action: null, from: null, to: null })).toEqual('?entity=channel');
  });

  test('carries every filter together', () => {
    const qs = revisionsQuery({ entity: 'channel', action: 'save', from: '2026-09-01', to: '2026-09-19' });

    expect(qs).toEqual('?entity=channel&action=save&from=2026-09-01&to=2026-09-19');
  });
});

describe('formatBytes', () => {
  test.each([
    [0, '0 B'],
    [512, '512 B'],
    [2048, '2.0 KB'],
    [15360, '15 KB'],
    [1572864, '1.5 MB'],
  ])('formats %s as %s', (byteLength, expected) => {
    expect(formatBytes(byteLength)).toEqual(expected);
  });
});

describe('revisionsQuery with a sort', () => {
  const none = { entity: null, action: null, from: null, to: null };

  test('leaves the sort out until a heading is pressed', () => {
    expect(revisionsQuery(none)).toEqual('');
    expect(revisionsQuery(none, null)).toEqual('');
  });

  test('names the sort and its direction once one is pressed, newest first included', () => {
    expect(revisionsQuery(none, { key: 'createdAt', dir: 'desc' })).toEqual('?sort=createdAt&dir=desc');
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
