import { flushPromises, type VueWrapper } from '@vue/test-utils';

import { SOURCE_TEXT } from '@/admin/lib/subscriber-milestones-publish';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';

import { mountPage } from './mount-page';

/**
 * The edit panel of 登録者数の節目 with a count a listener read off the
 * channel page (#318): the date is held to the day, and no source is needed.
 */

const MEMBER = { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'いちばん', colorKey: '#111111' };

function milestone(overrides: Partial<SubscriberMilestone> = {}): SubscriberMilestone {
  return {
    milestoneId: 1,
    channelId: MEMBER.channelId,
    datePrecision: 'month',
    reachedDate: '2024-01',
    subscriberCount: 10000,
    announcedBy: 'listener',
    eventId: null,
    status: 'draft',
    memo: null,
    createdAt: '2024-01-10T00:00:00Z',
    updatedAt: '2024-01-10T00:00:00Z',
    version: 1,
    sources: [],
    ...overrides,
  };
}

let row: SubscriberMilestone;
const requests: string[] = [];
/** What a 保存 is answered with: refused as changed by another screen, which has saved `row` meanwhile. */
const SAVE_REFUSED = { error: '他の画面で変更されています', detail: 'edit_version moved', changedElsewhere: true };

function answerFor(request: string): unknown {
  if (request.startsWith('GET /subscribers/milestones')) return { milestones: [row] };
  if (request === 'GET /subscribers/pending') {
    return { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false };
  }
  if (request === 'GET /members') return { members: [MEMBER] };
  if (request === 'GET /footprints/events') return { events: [] };
  if (request === 'POST /subscribers/source-check') return { marks: [], enough: false };

  return {};
}

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  requests.push(request);

  if (request === 'PUT /subscribers/milestones/1') {
    return new Response(JSON.stringify(SAVE_REFUSED), { status: 409, headers: { 'content-type': 'application/json' } });
  }

  return new Response(JSON.stringify(answerFor(request)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});

let wrapper: VueWrapper;

beforeEach(() => {
  row = milestone();
  requests.length = 0;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  wrapper.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fakeFetch.mockClear();
});

async function open(): Promise<void> {
  wrapper = await mountPage(SubscribersPage);
  await flushPromises();
}

/** Waits out the panel's delay before it asks for the source check. */
async function settleSourceCheck(): Promise<void> {
  await vi.advanceTimersByTimeAsync(500);
  await flushPromises();
}

describe('SubscriberMilestoneInspector.vue, read off the channel page', () => {
  test('holds the date to the day once chosen, and the month cannot be chosen', async () => {
    await open();

    const precision = wrapper.get<HTMLSelectElement>('#m-prec');

    expect(precision.element.value).toBe('month');

    await wrapper.get('#m-by').setValue('channel_page');

    expect(precision.element.value).toBe('day');
    expect(wrapper.get<HTMLOptionElement>('#m-prec option[value="month"]').element.disabled).toBe(true);
  });

  test('gives the month back, and lets it be chosen, once another announcer is chosen again', async () => {
    await open();
    await wrapper.get('#m-by').setValue('channel_page');
    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('month');
    expect(wrapper.get<HTMLOptionElement>('#m-prec option[value="month"]').element.disabled).toBe(false);
  });

  test('keeps a listener at the day it was set to by hand', async () => {
    await open();
    await wrapper.get('#m-prec').setValue('day');
    await wrapper.get('#m-by').setValue('channel_page');
    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('day');
  });

  test("holds the date to the day when a refetch brings another screen's month in", async () => {
    row = milestone({ datePrecision: 'day', reachedDate: '2024-01-10' });
    await open();
    await wrapper.get('#m-by').setValue('channel_page');

    // Another screen saves the month meanwhile, and this one's 保存 is refused for it.
    row = milestone({ datePrecision: 'month', reachedDate: '2024-01', version: 2 });
    await wrapper
      .findAll('.inspector-foot button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    expect(requests.filter((r) => r.startsWith('GET /subscribers/milestones')).length).toBeGreaterThan(1);
    expect(wrapper.get<HTMLSelectElement>('#m-by').element.value).toBe('channel_page');
    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('day');
  });

  test('still gives the month back after a refetch that keeps the announcer chosen', async () => {
    await open();
    await wrapper.get('#m-by').setValue('channel_page');

    // Another screen saves another field meanwhile, and this one's 保存 is refused for it.
    row = milestone({ subscriberCount: 20000, version: 2 });
    await wrapper
      .findAll('.inspector-foot button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    expect(wrapper.get<HTMLSelectElement>('#m-by').element.value).toBe('channel_page');
    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('day');

    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('month');
  });

  test('forgets the month chosen before, once what was typed is discarded', async () => {
    vi.stubGlobal('confirm', () => true);
    row = milestone({ announcedBy: 'channel_page', datePrecision: 'day', reachedDate: '2024-01-10' });
    await open();

    // Typed: a month for a listener, then back to the channel page, and a count.
    await wrapper.get('#m-by').setValue('listener');
    await wrapper.get('#m-prec').setValue('month');
    await wrapper.get('#m-by').setValue('channel_page');
    await wrapper.get('#m-count').setValue('12000');

    // A filter that keeps the row asks to discard it, and the row is shown as saved.
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '下書き')!
      .trigger('click');
    await flushPromises();

    expect(wrapper.get<HTMLInputElement>('#m-count').element.value).toBe('10000');

    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('day');
  });

  // #319: holding the date to the day changes the date as choosing the day would.
  test('empties a month as the day is held to, and gives the month back with its date', async () => {
    await open();

    const date = () => wrapper.get<HTMLInputElement>('#m-date').element;

    expect(date().value).toBe('2024-01');

    await wrapper.get('#m-by').setValue('channel_page');

    expect(date().type).toBe('date');
    expect(date().value).toBe('');

    await wrapper.get('#m-by').setValue('listener');

    expect(date().type).toBe('month');
    expect(date().value).toBe('2024-01');
  });

  test('keeps a day picked meanwhile, cut to its month, once another announcer is chosen again', async () => {
    await open();
    await wrapper.get('#m-by').setValue('channel_page');
    await wrapper.get('#m-date').setValue('2024-02-15');
    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLSelectElement>('#m-prec').element.value).toBe('month');
    expect(wrapper.get<HTMLInputElement>('#m-date').element.value).toBe('2024-02');
  });

  test('says no source is enough, and asks the worker nothing for it', async () => {
    await open();
    await wrapper.get('#m-by').setValue('channel_page');
    await settleSourceCheck();

    expect(wrapper.find('.src-ok').text()).toBe(SOURCE_TEXT.enough);
    expect(requests).not.toContain('POST /subscribers/source-check');
  });

  test('still says no source is not enough for a listener', async () => {
    await open();
    await settleSourceCheck();

    expect(wrapper.find('.src-ok').exists()).toBe(false);
    expect(wrapper.get('#m-sources-title').text()).toBe(SOURCE_TEXT.notEnoughTitle);
  });
});
