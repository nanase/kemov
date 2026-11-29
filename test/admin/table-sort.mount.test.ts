import { flushPromises, type VueWrapper } from '@vue/test-utils';

import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import HistoryPage from '@/admin/pages/HistoryPage.vue';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';
import VideosPage from '@/admin/pages/VideosPage.vue';

import { mountPage } from './mount-page';

/**
 * Sorting a list by a heading (#322): the rows a screen holds sort on the
 * screen, without moving what is selected or ticked; a list the worker
 * answers only a page of is asked for again in the order pressed.
 */

function milestone(milestoneId: number, subscriberCount: number): SubscriberMilestone {
  return {
    milestoneId,
    channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    datePrecision: 'day',
    reachedDate: `2024-01-0${milestoneId}`,
    subscriberCount,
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

let requests: string[];
let wrapper: VueWrapper;

function answerFor(request: string): unknown {
  if (request.startsWith('GET /subscribers/milestones')) {
    return { milestones: [milestone(1, 30000), milestone(2, 10000), milestone(3, 20000)] };
  }
  if (request === 'GET /subscribers/pending') {
    return { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false };
  }
  if (request === 'GET /members') return { members: [] };
  if (request === 'GET /footprints/events') return { events: [] };
  if (request.startsWith('GET /videos')) return { videos: [] };
  if (request === 'GET /video-overrides') return { videoOverrides: [] };
  if (request.startsWith('GET /revisions')) return { revisions: [] };
  if (request === 'GET /publications') return { publications: [] };

  return {};
}

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

      requests.push(request);

      return new Response(JSON.stringify(answerFor(request)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  wrapper.unmount();
  vi.unstubAllGlobals();
});

function heading(label: string) {
  const th = wrapper.findAll('thead th').find((h) => h.text().replace(/[▲▼]/g, '') === label);

  if (th === undefined) throw new Error(`no heading ${label}`);

  return th;
}

async function press(label: string): Promise<void> {
  await heading(label).find('button').trigger('click');
  await flushPromises();
}

/** The milestone_id of each row, top to bottom. */
function rowIds(): string[] {
  return wrapper.findAll('tbody tr').map((tr) => tr.findAll('td').at(-1)!.text());
}

describe('登録者数の節目', () => {
  beforeEach(async () => {
    wrapper = await mountPage(SubscribersPage);
    await flushPromises();
  });

  test('starts in the order the worker answered, marked on the column it is sorted by', () => {
    expect(rowIds()).toEqual(['1', '2', '3']);
    expect(heading('達成日').attributes('aria-sort')).toBe('ascending');
    expect(heading('登録者数').attributes('aria-sort')).toBeUndefined();
  });

  test('sorts by the heading pressed, and turns it the other way when pressed again', async () => {
    await press('登録者数');

    expect(rowIds()).toEqual(['2', '3', '1']);
    expect(heading('登録者数').attributes('aria-sort')).toBe('ascending');
    expect(heading('達成日').attributes('aria-sort')).toBeUndefined();

    await press('登録者数');

    expect(rowIds()).toEqual(['1', '3', '2']);
    expect(heading('登録者数').attributes('aria-sort')).toBe('descending');
  });

  test('keeps the selected and the ticked rows, and asks the worker for nothing', async () => {
    const rowOf = (id: string) => wrapper.findAll('tbody tr').find((tr) => tr.findAll('td').at(-1)!.text() === id)!;

    await rowOf('3').trigger('click');
    await rowOf('2').find('input[type="checkbox"]').setValue(true);

    const before = requests.length;

    await press('登録者数');

    expect(requests.length).toBe(before);
    expect(rowOf('3').attributes('aria-selected')).toBe('true');
    expect((rowOf('2').find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
    expect((rowOf('1').find('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
  });
});

describe('配信・動画', () => {
  test('asks the worker for the list again in the order pressed', async () => {
    wrapper = await mountPage(VideosPage);
    await flushPromises();

    expect(heading('公開').attributes('aria-sort')).toBe('descending');

    await press('公開');
    expect(requests).toContain('GET /videos?sort=publishedAt&dir=asc');

    await press('タイトル');
    expect(requests).toContain('GET /videos?sort=title&dir=asc');
    expect(heading('タイトル').attributes('aria-sort')).toBe('ascending');
  });
});

describe('版の履歴', () => {
  test('asks the worker for the history again in the order pressed', async () => {
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    await press('entity');
    expect(requests).toContain('GET /revisions?sort=entity&dir=asc');

    await press('entity');
    expect(requests).toContain('GET /revisions?sort=entity&dir=desc');
  });
});
