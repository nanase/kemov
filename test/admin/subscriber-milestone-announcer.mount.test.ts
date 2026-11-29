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

  test('lets the month be chosen again for a listener', async () => {
    await open();
    await wrapper.get('#m-by').setValue('channel_page');
    await wrapper.get('#m-by').setValue('listener');

    expect(wrapper.get<HTMLOptionElement>('#m-prec option[value="month"]').element.disabled).toBe(false);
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
