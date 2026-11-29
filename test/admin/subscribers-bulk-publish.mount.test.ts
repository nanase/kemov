import { flushPromises, type VueWrapper } from '@vue/test-utils';

import { BULK_TEXT } from '@/admin/lib/bulk-publish';
import type { BulkPublishAnswer } from '@/admin/lib/bulk-publish-answer';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';

import { mountPage } from './mount-page';

/**
 * まとめて公開 on SubscribersPage.vue (#321): the ticked drafts go to the
 * worker in one request, and the panel the run leaves says what became of
 * each - rather than a read and a 「公開」 for every row, one after another.
 */

function milestone(milestoneId: number): SubscriberMilestone {
  return {
    milestoneId,
    channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    datePrecision: 'day',
    reachedDate: `2024-01-0${milestoneId}`,
    subscriberCount: 10000 * milestoneId,
    announcedBy: 'member',
    eventId: null,
    status: 'draft',
    memo: null,
    createdAt: '2024-02-01 00:00:00',
    updatedAt: '2024-02-01 00:00:00',
    version: 1,
    sources: [],
  };
}

const SOURCES_PROBLEM = '出典が足りません。ホワイトリストの出典か、別のサイトの出典を足してください。';

/** Every request the page made, as `METHOD /path` under /admin/api, with the body of a POST. */
let requests: { request: string; body: unknown }[];
let wrapper: VueWrapper;

function answerFor(request: string): unknown {
  if (request.startsWith('GET /subscribers/milestones')) return { milestones: [milestone(1), milestone(2)] };
  if (request === 'GET /subscribers/pending') {
    return { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false };
  }
  if (request === 'GET /members') return { members: [] };
  if (request === 'GET /footprints/events') return { events: [] };
  if (request === 'POST /subscribers/bulk-publish') {
    const answer: BulkPublishAnswer<number> = {
      rows: [
        { key: 1, result: 'published' },
        { key: 2, result: 'refused', error: SOURCES_PROBLEM },
      ],
      behind: false,
    };

    return answer;
  }

  return {};
}

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  requests.push({ request, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });

  return new Response(JSON.stringify(answerFor(request)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});

beforeEach(async () => {
  requests = [];
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', () => true);

  wrapper = await mountPage(SubscribersPage);
  await flushPromises();
});

afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
  fakeFetch.mockClear();
});

function button(text: string) {
  const found = wrapper.findAll('button').find((b) => b.text() === text);

  if (found === undefined) throw new Error(`no button ${text}`);

  return found;
}

test('publishes the ticked drafts in one request, and says what became of each', async () => {
  await wrapper.get(`input[aria-label="${BULK_TEXT.selectAll}"]`).setValue(true);
  await button(BULK_TEXT.publish).trigger('click');
  requests = [];
  await button(BULK_TEXT.confirm).trigger('click');
  await flushPromises();

  const writes = requests.filter(({ request }) => !request.startsWith('GET '));

  expect(writes).toEqual([{ request: 'POST /subscribers/bulk-publish', body: { ids: [1, 2] } }]);
  // Nothing is read row by row: the worker reads each row itself.
  expect(requests.some(({ request }) => /^GET \/subscribers\/milestones\/\d+$/.test(request))).toBe(false);

  const panel = wrapper.text();

  expect(panel).toContain(BULK_TEXT.heading(2, 1));
  expect(panel).toContain(BULK_TEXT.failed(1));
  expect(panel).toContain(SOURCES_PROBLEM);
});
