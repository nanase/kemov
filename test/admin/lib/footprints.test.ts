import { sortRows } from '@/admin/lib/table-sort';
import {
  emptyFormFields,
  FOOTPRINTS_COLUMNS,
  FOOTPRINTS_SORT,
  fieldForSaveError,
  footprintsQuery,
  kindLabel,
  KINDS,
  STATUS_OPTIONS,
  toFormFields,
  withKeptRow,
  withLeadsAmongMembers,
  type FootprintsEvent,
} from '@/admin/lib/footprints';

describe('KINDS', () => {
  test('has 15 entries, matching worker/src/admin/footprints.ts', () => {
    expect(KINDS).toHaveLength(15);
  });

  test('every value is unique', () => {
    expect(new Set(KINDS.map((k) => k.value)).size).toEqual(KINDS.length);
  });
});

describe('kindLabel', () => {
  test('answers the label for a known kind', () => {
    expect(kindLabel('debut')).toEqual('デビュー');
  });

  test('falls back to the raw value for an unknown kind', () => {
    expect(kindLabel('nope')).toEqual('nope');
  });
});

// The filter is a query on the status column. 「あとで」 (`review`) is gone
// since #281, and 公開待ち never was a status (#185).
describe('STATUS_OPTIONS', () => {
  test('filters by the two statuses #277 decided, and nothing else', () => {
    expect(STATUS_OPTIONS).toEqual([
      { value: 'all', label: 'すべて' },
      { value: 'draft', label: '下書き' },
      { value: 'published', label: '公開中' },
    ]);
  });
});

describe('footprintsQuery', () => {
  test('is empty when status is all and q is blank', () => {
    expect(footprintsQuery('all', '')).toEqual('');
    expect(footprintsQuery('all', '   ')).toEqual('');
  });

  test('narrows by status alone', () => {
    expect(footprintsQuery('draft', '')).toEqual('?status=draft');
  });

  test('narrows by q alone, trimmed', () => {
    expect(footprintsQuery('all', '  デビュー  ')).toEqual(`?q=${encodeURIComponent('デビュー')}`);
  });

  test('narrows by both together', () => {
    expect(footprintsQuery('review', 'x')).toEqual('?status=review&q=x');
  });
});

describe('fieldForSaveError', () => {
  test.each([
    ['datePrecision must be day or month', 'datePrecision'],
    ['startDate must be YYYY-MM-DD', 'startDate'],
    ['startsAt must be YYYY-MM-DDTHH:MM:SSZ or null', 'startsAt'],
    ['endDate is before startDate', 'endDate'],
    ['kind must be one of project, announcement, ...', 'kind'],
    ['title must not be empty', 'title'],
    ['videoId must be 11 characters', 'videoId'],
    ['every source url must start with https://', 'sources'],
    ['unknown channelIds: UCnope', 'channelIds'],
    ['every leadChannelIds entry must also be in channelIds', 'leadChannelIds'],
    ['a debut needs at least one leadChannelIds entry', 'leadChannelIds'],
    ['emphasized must be a boolean', 'emphasized'],
  ])('maps %s to %s', (message, field) => {
    expect(fieldForSaveError(message)).toEqual(field);
  });

  test('answers null for a message naming no field', () => {
    expect(fieldForSaveError('no footprints event 1')).toBeNull();
  });

  // startDate also appears inside "endDate is before startDate" - endDate
  // must win there since that is the field actually out of range.
  test('prefers the more specific field when a message names two', () => {
    expect(fieldForSaveError('endDate is before startDate')).toEqual('endDate');
  });
});

describe('toFormFields', () => {
  const event: FootprintsEvent = {
    eventId: 1,
    datePrecision: 'day',
    startDate: '2025-01-01',
    startsAt: null,
    endDate: null,
    kind: 'debut',
    emphasized: true,
    title: 'デビュー配信',
    place: 'YouTube',
    supplement: null,
    videoId: null,
    status: 'published',
    memo: null,
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    version: 1,
    channelIds: ['UCaaa'],
    leadChannelIds: ['UCaaa'],
    sources: [{ url: 'https://example.com', title: null }],
  };

  test('carries over every field a save sends', () => {
    expect(toFormFields(event)).toEqual({
      datePrecision: 'day',
      startDate: '2025-01-01',
      startsAt: null,
      endDate: null,
      kind: 'debut',
      emphasized: true,
      title: 'デビュー配信',
      place: 'YouTube',
      supplement: null,
      videoId: null,
      memo: null,
      channelIds: ['UCaaa'],
      leadChannelIds: ['UCaaa'],
      sources: [{ url: 'https://example.com', title: null }],
    });
  });

  test('deep-copies channelIds, leadChannelIds and sources, so editing the result leaves the row untouched', () => {
    const fields = toFormFields(event);

    fields.channelIds.push('UCbbb');
    fields.leadChannelIds.push('UCbbb');
    fields.sources[0]!.url = 'https://changed.example.com';

    expect(event.channelIds).toEqual(['UCaaa']);
    expect(event.leadChannelIds).toEqual(['UCaaa']);
    expect(event.sources).toEqual([{ url: 'https://example.com', title: null }]);
  });
});

describe('emptyFormFields', () => {
  test('starts as an empty draft, ready to publish once filled in', () => {
    expect(emptyFormFields('2026-09-19')).toEqual({
      datePrecision: 'day',
      startDate: '2026-09-19',
      startsAt: null,
      endDate: null,
      kind: 'other',
      emphasized: false,
      title: '',
      place: null,
      supplement: null,
      videoId: null,
      memo: null,
      channelIds: [],
      leadChannelIds: [],
      sources: [],
    });
  });
});

describe('withKeptRow', () => {
  function row(eventId: number, title = `行 ${eventId}`): FootprintsEvent {
    return {
      eventId,
      datePrecision: 'day',
      startDate: '2025-01-01',
      startsAt: null,
      endDate: null,
      kind: 'other',
      emphasized: false,
      title,
      place: null,
      supplement: null,
      videoId: null,
      status: 'draft',
      memo: null,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
      version: 1,
      channelIds: [],
      leadChannelIds: [],
      sources: [],
    };
  }

  test('puts a row the filter no longer takes back where it was', () => {
    expect(withKeptRow([row(1), row(3)], row(2), 1).map((e) => e.eventId)).toEqual([1, 2, 3]);
  });

  test('puts it last when the list has become shorter than where it was', () => {
    expect(withKeptRow([row(1)], row(5), 4).map((e) => e.eventId)).toEqual([1, 5]);
  });

  // The list's own copy is the newer one: it was read after the save.
  test('leaves the rows as they are when they still hold it', () => {
    const rows = [row(1), row(2, '新しい題')];

    expect(withKeptRow(rows, row(2, '古い題'), 0)).toBe(rows);
  });
});

describe('withLeadsAmongMembers', () => {
  test('takes out a lead that is no longer a member', () => {
    const fields = { ...emptyFormFields('2026-11-27'), channelIds: ['UCb'], leadChannelIds: ['UCa', 'UCb'] };

    expect(withLeadsAmongMembers(fields).leadChannelIds).toEqual(['UCb']);
  });

  test('leaves the rest of the fields as they are', () => {
    const fields = { ...emptyFormFields('2026-11-27'), channelIds: ['UCa'], leadChannelIds: ['UCa'] };

    expect(withLeadsAmongMembers(fields)).toEqual(fields);
  });
});

describe('FOOTPRINTS_COLUMNS', () => {
  function row(eventId: number, fields: Partial<FootprintsEvent> = {}): FootprintsEvent {
    return {
      eventId,
      datePrecision: 'day',
      startDate: '2025-01-01',
      startsAt: null,
      endDate: null,
      kind: 'other',
      emphasized: false,
      title: `行 ${eventId}`,
      place: null,
      supplement: null,
      videoId: null,
      status: 'draft',
      memo: null,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
      version: 1,
      channelIds: [],
      leadChannelIds: [],
      sources: [],
      ...fields,
    };
  }

  const ids = (rows: FootprintsEvent[]): number[] => rows.map((e) => e.eventId);

  test('starts in the order the worker answers: by date, then event_id', () => {
    const answered = [
      row(2, { startDate: '2024-05' }),
      row(1, { startDate: '2024-05-01' }),
      row(3, { startDate: '2024-05-01' }),
    ];

    expect(ids(sortRows(answered, FOOTPRINTS_COLUMNS, FOOTPRINTS_SORT))).toEqual([2, 1, 3]);
  });

  test('puts a month-only date before the days in it', () => {
    const rows = [row(1, { startDate: '2024-05-02' }), row(2, { startDate: '2024-05', datePrecision: 'month' })];

    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'date', dir: 'asc' }))).toEqual([2, 1]);
    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'date', dir: 'desc' }))).toEqual([1, 2]);
  });

  test('sorts the status and the kind by the order they are defined in, not by their labels', () => {
    const rows = [row(1, { status: 'published', kind: 'debut' }), row(2, { status: 'draft', kind: 'project' })];

    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'status', dir: 'asc' }))).toEqual([2, 1]);
    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'kind', dir: 'asc' }))).toEqual([2, 1]);
  });

  test('sorts the sources by how many there are', () => {
    const source = { url: 'https://example.com/', title: null };
    const rows = [row(1, { sources: [source, source] }), row(2), row(3, { sources: [source] })];

    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'sources', dir: 'asc' }))).toEqual([2, 3, 1]);
  });

  test('sorts the title as words and the event_id as a number', () => {
    const rows = [row(10, { title: '第10回' }), row(9, { title: '第9回' })];

    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'title', dir: 'asc' }))).toEqual([9, 10]);
    expect(ids(sortRows(rows, FOOTPRINTS_COLUMNS, { key: 'eventId', dir: 'asc' }))).toEqual([9, 10]);
  });
});
