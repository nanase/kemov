import type { FootprintsEvent } from '@/admin/lib/footprints';
import { pageTitle, SIDEBAR_GROUPS } from '@/admin/lib/sidebar';
import { sortRows } from '@/admin/lib/table-sort';
import {
  ANNOUNCERS,
  announcerLabel,
  emptyFormFields,
  fieldForSaveError,
  formatCount,
  linkableEvents,
  milestonesColumns,
  milestonesQuery,
  MILESTONES_SORT,
  milestoneTitle,
  keepsSourcesPrivate,
  needsNoSource,
  publicAnnouncerOf,
  precisionFixedBy,
  toFormFields,
  toRequestBody,
  type SubscriberMilestone,
} from '@/admin/lib/subscriber-milestones';

const MILESTONE: SubscriberMilestone = {
  milestoneId: 7,
  channelId: 'UCdummy',
  datePrecision: 'day',
  reachedDate: '2031-04-05',
  subscriberCount: 12345,
  announcedBy: 'member',
  eventId: 3,
  status: 'draft',
  memo: null,
  createdAt: '2031-04-06T00:00:00Z',
  updatedAt: '2031-04-06T00:00:00Z',
  version: 1,
  sources: [{ url: 'https://example.com/a', title: null }],
};

describe('ANNOUNCERS', () => {
  test('has the values worker/src/admin/subscriber-milestones.ts accepts, in its order', () => {
    expect(ANNOUNCERS.map((a) => a.value)).toEqual(['member', 'official', 'listener', 'channel_page']);
  });

  // #318: the owner's name for it on the admin site.
  test('names a count read off the channel page as the listener who read it', () => {
    expect(announcerLabel('channel_page')).toEqual('リスナー（チャンネルで確認）');
  });

  test('holds only a count read off the channel page to the day, and lets only it go without a source', () => {
    expect(ANNOUNCERS.map((a) => [a.value, precisionFixedBy(a.value), needsNoSource(a.value)])).toEqual([
      ['member', null, false],
      ['official', null, false],
      ['listener', null, false],
      ['channel_page', 'day', true],
    ]);
  });

  test('publishes a count read off the channel page as a listener post, and every other as it is', () => {
    expect(ANNOUNCERS.map((a) => publicAnnouncerOf(a.value))).toEqual(['member', 'official', 'listener', 'listener']);
  });

  test('keeps the source URLs of a listener post and a count read off the channel page off the public site', () => {
    expect(ANNOUNCERS.filter((a) => keepsSourcesPrivate(a.value)).map((a) => a.value)).toEqual([
      'listener',
      'channel_page',
    ]);
  });

  test('announcerLabel falls back to the raw value for an unknown one', () => {
    expect(announcerLabel('listener')).toEqual('リスナー');
    expect(announcerLabel('nope')).toEqual('nope');
  });
});

describe('milestonesQuery', () => {
  test('is empty when nothing narrows the list', () => {
    expect(milestonesQuery('all', 'all')).toEqual('');
  });

  test('carries the member and the status the worker reads', () => {
    expect(milestonesQuery('UCdummy', 'all')).toEqual('?channelId=UCdummy');
    expect(milestonesQuery('all', 'published')).toEqual('?status=published');
    expect(milestonesQuery('UCdummy', 'draft')).toEqual('?channelId=UCdummy&status=draft');
  });
});

describe('toFormFields', () => {
  test('copies the sources, so editing the form leaves the row alone', () => {
    const fields = toFormFields(MILESTONE);

    fields.sources[0]!.url = 'https://example.com/b';

    expect(MILESTONE.sources[0]!.url).toEqual('https://example.com/a');
    expect(fields.subscriberCount).toEqual('12345');
  });
});

// Neither the date nor the count may start as a value that could be saved
// without anyone having typed it (#222).
describe('emptyFormFields', () => {
  test('starts with no date and no count', () => {
    const fields = emptyFormFields('UCdummy');

    expect(fields.channelId).toEqual('UCdummy');
    expect(fields.reachedDate).toEqual('');
    expect(fields.subscriberCount).toEqual('');
  });
});

describe('toRequestBody', () => {
  const base = toFormFields(MILESTONE);

  test('sends the count as a number, without thousands separators', () => {
    expect(toRequestBody({ ...base, subscriberCount: '20,000' }).subscriberCount).toEqual(20000);
    expect(toRequestBody({ ...base, subscriberCount: ' 5000 ' }).subscriberCount).toEqual(5000);
  });

  // The worker is what refuses a count, with its own reason. Reading "2万"
  // as 2 here would save a number nobody announced.
  test('sends a count it cannot read as it is, for the worker to refuse', () => {
    expect(toRequestBody({ ...base, subscriberCount: '2万' }).subscriberCount).toEqual('2万');
    expect(toRequestBody({ ...base, subscriberCount: '' }).subscriberCount).toEqual('');
    expect(toRequestBody({ ...base, subscriberCount: '1.5' }).subscriberCount).toEqual('1.5');
  });

  test('sends an empty memo and an empty source title as null', () => {
    const body = toRequestBody({ ...base, memo: '  ', sources: [{ url: ' https://example.com/c ', title: '' }] });

    expect(body.memo).toBeNull();
    expect(body.sources).toEqual([{ url: 'https://example.com/c', title: null }]);
  });
});

describe('formatCount and milestoneTitle', () => {
  test('write the count with separators', () => {
    expect(formatCount(12345)).toEqual('12,345');
    expect(milestoneTitle(MILESTONE, 'ダミー')).toEqual('ダミー 12,345 人（2031-04-05）');
  });
});

describe('linkableEvents', () => {
  test('keeps only the events of kind milestone', () => {
    const events = [
      { eventId: 1, kind: 'milestone' },
      { eventId: 2, kind: 'music' },
    ] as FootprintsEvent[];

    expect(linkableEvents(events).map((e) => e.eventId)).toEqual([1]);
  });
});

describe('fieldForSaveError', () => {
  test('marks the field a save message names', () => {
    expect(fieldForSaveError('reachedDate must be YYYY-MM-DD')).toEqual('reachedDate');
    expect(fieldForSaveError('subscriberCount must be an integer')).toEqual('subscriberCount');
    expect(fieldForSaveError('unknown channelId: UCx')).toEqual('channelId');
    expect(fieldForSaveError('every source url must start with https://')).toEqual('sources');
  });

  test('reads the publish check, which names no field', () => {
    expect(fieldForSaveError('there are no sources')).toEqual('sources');
    expect(fieldForSaveError('footprints event 3 is not a milestone')).toEqual('eventId');
  });

  // AdminApiError joins a publish's reasons with " / ".
  test('marks the first field named when several are', () => {
    expect(fieldForSaveError('there are no sources / footprints event 3 is not a milestone')).toEqual('sources');
    expect(fieldForSaveError('footprints event 3 is not a milestone / there are no sources')).toEqual('eventId');
  });

  test('is null for a message about no field', () => {
    expect(fieldForSaveError('withdraw this milestone before deleting it')).toBeNull();
  });
});

describe('the sidebar', () => {
  test('lists 登録者数の節目 right after 統計', () => {
    const pages = SIDEBAR_GROUPS.find((g) => g.label === 'データ')!.items.map((i) => i.page);

    expect(pages.indexOf('subscribers')).toEqual(pages.indexOf('snaps') + 1);
    expect(pageTitle('subscribers')).toEqual('登録者数の節目');
  });
});

describe('milestonesColumns', () => {
  const row = (milestoneId: number, fields: Partial<SubscriberMilestone> = {}): SubscriberMilestone => ({
    ...MILESTONE,
    milestoneId,
    ...fields,
  });
  const titles: Record<number, string> = { 1: 'ぼ', 2: 'ほ' };
  const columns = milestonesColumns(['UCb', 'UCa'], (eventId) => titles[eventId] ?? `event_id ${eventId}`);
  const ids = (rows: SubscriberMilestone[]): number[] => rows.map((m) => m.milestoneId);

  test('starts in the order the worker answers: by the date reached', () => {
    const rows = [row(3, { reachedDate: '2024-05' }), row(1, { reachedDate: '2024-05-01' })];

    expect(ids(sortRows(rows, columns, MILESTONES_SORT))).toEqual([3, 1]);
  });

  test("sorts the members by the members' saved order, a member it does not know last", () => {
    const rows = [row(1, { channelId: 'UCa' }), row(2, { channelId: 'UCgone' }), row(3, { channelId: 'UCb' })];

    expect(ids(sortRows(rows, columns, { key: 'member', dir: 'asc' }))).toEqual([3, 1, 2]);
    expect(ids(sortRows(rows, columns, { key: 'member', dir: 'desc' }))).toEqual([1, 3, 2]);
  });

  test('sorts the count as a number and the announcer by the order they are defined in', () => {
    const rows = [
      row(1, { subscriberCount: 10000, announcedBy: 'listener' }),
      row(2, { subscriberCount: 9000, announcedBy: 'member' }),
    ];

    expect(ids(sortRows(rows, columns, { key: 'count', dir: 'asc' }))).toEqual([2, 1]);
    expect(ids(sortRows(rows, columns, { key: 'announcedBy', dir: 'asc' }))).toEqual([2, 1]);
  });

  test('sorts the linked event by its title, a milestone with none last both ways', () => {
    const rows = [row(1, { eventId: null }), row(2, { eventId: 1 }), row(3, { eventId: 2 })];

    expect(ids(sortRows(rows, columns, { key: 'event', dir: 'asc' }))).toEqual([3, 2, 1]);
    expect(ids(sortRows(rows, columns, { key: 'event', dir: 'desc' }))).toEqual([2, 3, 1]);
  });
});
