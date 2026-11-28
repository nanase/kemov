import { flushPromises, type VueWrapper } from '@vue/test-utils';
import type { Router } from 'vue-router';

import { writesSettled } from '@/admin/lib/api';
import { EDITING_TEXT } from '@/admin/lib/editing';
import { lazyPage, reloadWhenPageFails } from '@/admin/lib/page-load';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';

import { mountPage } from './mount-page';

/**
 * SubscribersPage.vue left for another screen (#320): after a 公開, and for
 * a screen whose file a deploy has replaced - with changes typed into the edit
 * panel, which are kept until the page is really loaded again, and while a
 * 公開 is on its way, which is left to land first.
 */

/** What the browser throws for a screen's file that is gone: the import is refused. */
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

/** The request the server holds unanswered until `release`. */
let held: string;
let release: () => void;

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  if (request === held) await new Promise<void>((resolve) => (release = resolve));

  return new Response(JSON.stringify(answerFor(request)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});
/** Says yes to 変更を破棄しますか, so that a test can see whether it was asked. */
const fakeConfirm = vi.fn(() => true);
/** The page loaded again, in place of window.location.assign. */
const assign = vi.fn<(href: string) => void>();

beforeEach(() => {
  row = milestone('draft', 1);
  held = '';
  sessionStorage.clear();
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', fakeConfirm);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fakeFetch.mockClear();
  fakeConfirm.mockClear();
  assign.mockClear();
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
        reloadWhenPageFails(r, { assign, storage: () => sessionStorage, online: () => true, writesSettled });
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

  test('with unsaved changes, asks first, and keeps them until the page is loaded again', async () => {
    await open();
    await wrapper.get('#m-memo').setValue('打ちかけ');

    await pageRouter.push('/gone').catch(() => {});
    await flushPromises();

    expect(fakeConfirm).toHaveBeenCalledExactlyOnceWith(EDITING_TEXT.confirmDiscard);
    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
    // The browser asks again as the page is left, and what was typed stays if it is told to stay.
    const unload = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(unload);

    expect(unload.defaultPrevented).toBe(true);
    expect(wrapper.get<HTMLTextAreaElement>('#m-memo').element.value).toBe('打ちかけ');
  });

  test('while a 公開 is on its way, loads the page again only once it is answered', async () => {
    await open();
    held = 'POST /subscribers/milestones/1/publish';

    const publish = wrapper.findAll('.inspector-foot button').find((b) => b.text() === '公開');

    await publish!.trigger('click');
    await pageRouter.push('/gone').catch(() => {});
    await flushPromises();

    expect(assign).not.toHaveBeenCalled();

    release();
    await flushPromises();

    expect(assign).toHaveBeenCalledExactlyOnceWith('/gone');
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
