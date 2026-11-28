import { flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Router } from 'vue-router';

import { EDITING_TEXT } from '@/admin/lib/editing';
import { lazyPage, reloadWhenPageFails } from '@/admin/lib/page-load';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';
import router from '@/admin/router';

import { mountPage } from './mount-page';

/**
 * Leaving a screen (#320): after a 公開, and for a screen whose file a deploy
 * has replaced. A tab opened before the deploy asks for the file by its old
 * name; the router then dropped the navigation without a word, and the
 * sidebar seemed to do nothing. Now the page is loaded again at the URL that
 * was asked for.
 */

// What the browser throws for a file that is gone: the import is refused.
vi.mock('@/admin/pages/FootprintsPage.vue', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

const gone = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
const Elsewhere = { render: () => null };

const MEMBER = { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'いちばん', colorKey: '#111111' };

function milestone(status: string, version: number): SubscriberMilestone {
  return {
    milestoneId: 1,
    channelId: MEMBER.channelId,
    datePrecision: 'day',
    reachedDate: '2024-01-10',
    subscriberCount: 10000,
    announcedBy: 'member',
    eventId: null,
    status,
    memo: null,
    createdAt: '2024-01-10T00:00:00Z',
    updatedAt: '2024-01-10T00:00:00Z',
    version,
    sources: [{ url: 'https://news.example.com/a', title: null }],
  };
}

/** The row as the server holds it: a draft until 公開 is pressed. */
let row: SubscriberMilestone;

function answerFor(request: string): unknown {
  if (request.startsWith('GET /subscribers/milestones')) return { milestones: [row] };
  if (request === 'GET /subscribers/pending') {
    return { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false };
  }
  if (request === 'GET /members') return { members: [MEMBER] };
  if (request === 'GET /footprints/events') return { events: [] };
  if (request === 'POST /subscribers/source-check') return { marks: [{ kind: 'whitelist' }], enough: true };
  if (request === 'POST /subscribers/milestones/1/publish') {
    row = milestone('published', row.version + 1);

    return { milestone: row };
  }

  return {};
}

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  return new Response(JSON.stringify(answerFor(request)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});
const fakeConfirm = vi.fn(() => true);
const assign = vi.fn<(href: string) => void>();

beforeEach(() => {
  row = milestone('draft', 1);
  sessionStorage.clear();
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', fakeConfirm);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fakeFetch.mockClear();
  fakeConfirm.mockClear();
  assign.mockClear();
});

describe('the admin site’s router, for a screen whose file is gone', () => {
  beforeEach(() => {
    vi.spyOn(window.location, 'assign').mockImplementation((url) => assign(String(url)));
  });

  test('loads the page again at the URL asked for', async () => {
    await router.push('/footprints').catch(() => {});

    expect(assign).toHaveBeenCalledExactlyOnceWith('/admin/footprints');
  });

  test('loads it again once only, while the file is still gone', async () => {
    await router.push('/footprints').catch(() => {});
    // The page loaded again, and its file still cannot be read.
    await router.push('/footprints').catch(() => {});

    expect(assign).toHaveBeenCalledOnce();
  });

  test('loads it again after a screen that could be read, for the next deploy', async () => {
    await router.push('/footprints').catch(() => {});
    await router.push('/nothing-here');
    await router.push('/footprints').catch(() => {});

    expect(assign).toHaveBeenCalledTimes(2);
  });
});

describe('SubscribersPage.vue, left for another screen', () => {
  let wrapper: VueWrapper;
  let pageRouter: Router;

  async function open(): Promise<void> {
    wrapper = await mountPage(SubscribersPage, {
      routes: [
        { path: '/elsewhere', component: Elsewhere },
        { path: '/gone', component: lazyPage(gone) },
      ],
      setUp: (r) => {
        pageRouter = r;
        reloadWhenPageFails(r, { assign, storage: () => sessionStorage });
      },
    });
    await flushPromises();
  }

  afterEach(() => {
    wrapper.unmount();
  });

  test('after a 公開, goes to the other screen', async () => {
    await open();

    const publish = wrapper.findAll('.inspector-foot button').find((b) => b.text() === '公開');

    await publish!.trigger('click');
    await flushPromises();

    expect(wrapper.get('.inspector .chip.published').text()).toBe('公開中');

    await pageRouter.push('/elsewhere');

    expect(pageRouter.currentRoute.value.path).toBe('/elsewhere');
    expect(fakeConfirm).not.toHaveBeenCalled();
  });

  test('with unsaved changes, asks first, and loads the page again without asking twice', async () => {
    await open();
    await wrapper.get('#m-memo').setValue('打ちかけ');

    await pageRouter.push('/gone').catch(() => {});

    expect(fakeConfirm).toHaveBeenCalledExactlyOnceWith(EDITING_TEXT.confirmDiscard);
    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');

    // What was agreed to is thrown away: closing the tab for the load does not ask again.
    const unload = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(unload);

    expect(unload.defaultPrevented).toBe(false);
  });

  test('with unsaved changes the answer is no to, stays and keeps them', async () => {
    fakeConfirm.mockReturnValueOnce(false);
    await open();
    await wrapper.get('#m-memo').setValue('打ちかけ');

    await pageRouter.push('/gone').catch(() => {});

    expect(assign).not.toHaveBeenCalled();
    expect(pageRouter.currentRoute.value.path).toBe('/');
    expect(wrapper.get<HTMLTextAreaElement>('#m-memo').element.value).toBe('打ちかけ');
  });
});
