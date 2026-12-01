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
// A request answered with a 500, and one held until `release` is called.
let failing: RegExp | null;
let holding: RegExp | null;
let held: { request: string; go: () => void }[];
// The overrides the worker holds: a PUT saves one.
let overrides: unknown[];

/** Lets the held requests go - only those `only` matches, when given. */
async function release(only?: RegExp): Promise<void> {
  if (only === undefined) holding = null;

  const going = held.filter((h) => only === undefined || only.test(h.request));

  held = held.filter((h) => !going.includes(h));
  going.forEach((h) => h.go());
  await flushPromises();
}

const VIDEO = {
  videoId: 'vid1',
  channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
  title: '歌枠',
  publishedAt: '2026-09-01T00:00:00Z',
  type: 'streaming',
  availability: 'public',
  hasOverride: false,
};
// The only video on the first page of the list sorted by title, and of a search for 雑.
const OTHER_VIDEO = { ...VIDEO, videoId: 'vid2', title: '雑談' };
// What GET /videos answers in place of its usual page, when set.
let page: unknown[] | null;

function answerFor(request: string): unknown {
  if (request.startsWith('GET /subscribers/milestones')) {
    return { milestones: [milestone(1, 30000), milestone(2, 10000), milestone(3, 20000)] };
  }
  if (request === 'GET /subscribers/pending') {
    return { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false };
  }
  if (request === 'GET /members') return { members: [] };
  if (request === 'GET /footprints/events') return { events: [] };
  if (request.startsWith('GET /videos')) {
    const other = request.includes('sort=title') || request.includes(`q=${encodeURIComponent('雑')}`);

    return { videos: page ?? (other ? [OTHER_VIDEO] : [VIDEO]) };
  }
  if (request === 'GET /video-overrides') return { videoOverrides: overrides };
  if (request.startsWith('GET /revisions')) return { revisions: [] };
  if (request === 'GET /publications') return { publications: [] };

  return {};
}

beforeEach(() => {
  requests = [];
  failing = null;
  holding = null;
  held = [];
  overrides = [];
  page = null;
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

      requests.push(request);

      if (holding?.test(request)) await new Promise<void>((go) => held.push({ request, go }));

      const failed = failing?.test(request) ?? false;

      // A write that fails stores nothing. Only vid1 is ever written to.
      if (!failed && request.startsWith('DELETE /video-overrides/')) {
        overrides = overrides.filter((o) => (o as { videoId: string }).videoId !== 'vid1');
      }
      if (!failed && request.startsWith('PUT /video-overrides/')) {
        // The worker trims the title it stores, as a save can store other than what was sent.
        const sent = JSON.parse(String(init?.body)) as { title: string | null };

        overrides = [
          ...overrides.filter((o) => (o as { videoId: string }).videoId !== 'vid1'),
          { videoId: 'vid1', ...sent, title: sent.title?.trim() ?? null, updatedAt: '2026-11-29T00:00:00Z' },
        ];
      }

      return new Response(
        JSON.stringify(failed ? { error: '読み込みに失敗しました', detail: 'down' } : answerFor(request)),
        { status: failed ? 500 : 200, headers: { 'content-type': 'application/json' } },
      );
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
  beforeEach(async () => {
    wrapper = await mountPage(VideosPage);
    await flushPromises();
  });

  test('asks the worker for the list again in the order pressed', async () => {
    expect(heading('公開').attributes('aria-sort')).toBe('descending');

    await press('公開');
    expect(requests).toContain('GET /videos?sort=publishedAt&dir=asc');

    await press('タイトル');
    expect(requests).toContain('GET /videos?sort=title&dir=asc');
    expect(heading('タイトル').attributes('aria-sort')).toBe('ascending');
  });

  test('keeps the heading on the order shown when the new order cannot be read', async () => {
    failing = /sort=title/;
    await press('タイトル');

    expect(requests).toContain('GET /videos?sort=title&dir=asc');
    expect(heading('公開').attributes('aria-sort')).toBe('descending');
    expect(heading('タイトル').attributes('aria-sort')).toBeUndefined();

    // The next press starts from the order shown, not from the one that failed.
    failing = null;
    await press('タイトル');
    expect(requests.filter((r) => r === 'GET /videos?sort=title&dir=asc')).toHaveLength(2);
    expect(heading('タイトル').attributes('aria-sort')).toBe('ascending');
  });

  const titleInput = () => wrapper.find<HTMLInputElement>('input[aria-label="タイトルの上書き"]');

  async function typeTitle(text: string): Promise<void> {
    if (!titleInput().exists()) await wrapper.find('button[aria-label="タイトルの上書き"]').trigger('click');
    await titleInput().setValue(text);
  }

  const button = (text: string) => wrapper.findAll('button').find((b) => b.text() === text)!;

  async function searchFor(term: string): Promise<void> {
    await wrapper.find('input[aria-label="タイトルで絞り込み"]').setValue(term);
    await new Promise((go) => setTimeout(go, 350));
    await flushPromises();
  }

  /** Fails a read of the list, so that 再読み込み shows. */
  async function reloadShown(): Promise<void> {
    failing = /^GET \/videos/;
    await press('公開');
    failing = null;
  }

  // Each read of the list that leaves the open video out of what comes back:
  // the panel stays on it all the same (#322, #332).
  const leftOut = Object.entries({
    'a sort': () => press('タイトル'),
    'a search': () => searchFor('雑'),
    再読み込み: async () => {
      await reloadShown();
      page = [OTHER_VIDEO];
      await button('再読み込み').trigger('click');
      await flushPromises();
    },
  });

  test('opens the first row when the screen opens', () => {
    expect(wrapper.find('tbody tr').attributes('aria-selected')).toBe('true');
    expect(wrapper.find('.inspector-head .num').text()).toBe('vid1');
  });

  test('keeps an override typed while the new order is read', async () => {
    holding = /sort=/;
    await press('公開');
    await typeTitle('並べ替えを待つ間に打った題');
    await release();

    expect(requests).toContain('GET /videos?sort=publishedAt&dir=asc');
    expect(titleInput().element.value).toBe('並べ替えを待つ間に打った題');
  });

  test.each(leftOut)('keeps the open video open when %s leaves it out of the list', async (_, readAgain) => {
    await typeTitle('打った題');
    await readAgain();

    expect(wrapper.findAll('tbody tr').map((tr) => tr.text())).toEqual([expect.stringContaining('雑談')]);
    expect(wrapper.find('.inspector-head h3').text()).toBe('歌枠');
    expect(titleInput().element.value).toBe('打った題');

    // Another row pressed is opened as before.
    await wrapper.find('tbody tr').trigger('click');
    expect(wrapper.find('.inspector-head h3').text()).toBe('雑談');
  });

  test('keeps an override typed before a search reads the list again', async () => {
    await typeTitle('打った題');
    await wrapper.find('input[aria-label="タイトルで絞り込み"]').setValue('歌');
    await new Promise((go) => setTimeout(go, 350));
    await flushPromises();

    expect(requests).toContain(`GET /videos?q=${encodeURIComponent('歌')}`);
    expect(titleInput().element.value).toBe('打った題');
  });

  test('keeps an override typed before 再読み込み', async () => {
    failing = /sort=/;
    await press('公開');
    failing = null;
    await typeTitle('打った題');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '再読み込み')!
      .trigger('click');
    await flushPromises();

    expect(titleInput().element.value).toBe('打った題');
  });

  test('keeps an override typed while a save is on its way, and takes what was saved otherwise', async () => {
    await typeTitle('送った題');
    holding = /^PUT /;
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();
    await typeTitle('送った後に打った題');
    await release();

    expect(titleInput().element.value).toBe('送った後に打った題');

    await typeTitle('もう一度送った題');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    expect(titleInput().element.value).toBe('もう一度送った題');
  });

  // Field by field: the memo typed into is kept, and the title another screen saved meanwhile is shown.
  const memo = () => wrapper.find<HTMLTextAreaElement>('#f-memo');
  const savedElsewhere = (): void => {
    overrides = [
      {
        videoId: 'vid1',
        title: '別の画面の題',
        type: null,
        availability: null,
        memo: null,
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ];
  };

  test.each([
    ['a sort', () => press('公開')] as const,
    ['a search', () => searchFor('歌')] as const,
    ...leftOut.map(([name, readAgain]) => [`${name} that leaves the open video out`, readAgain] as const),
  ])('takes a field saved elsewhere and keeps the one typed into, after %s', async (_, readAgain) => {
    await memo().setValue('打ったメモ');
    savedElsewhere();
    await readAgain();

    expect(wrapper.find('.inspector-head h3').text()).toBe('別の画面の題');
    expect(memo().element.value).toBe('打ったメモ');
    expect(titleInput().element.value).toBe('別の画面の題');
  });

  test('takes a field saved elsewhere and keeps the one typed into, after 再読み込み', async () => {
    failing = /sort=/;
    await press('公開');
    failing = null;
    await memo().setValue('打ったメモ');
    savedElsewhere();
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '再読み込み')!
      .trigger('click');
    await flushPromises();

    expect(memo().element.value).toBe('打ったメモ');
    expect(titleInput().element.value).toBe('別の画面の題');
  });

  test('takes what a save stored for the fields sent, and keeps one typed into after it was sent', async () => {
    await typeTitle(' 送った題 ');
    holding = /^PUT /;
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();
    await memo().setValue('送った後に打ったメモ');
    await release();

    expect(titleInput().element.value).toBe('送った題');
    expect(memo().element.value).toBe('送った後に打ったメモ');
  });

  test.each(leftOut)('takes what a save stored for an open video %s left out of the list', async (_, readAgain) => {
    await readAgain();
    await typeTitle(' 送った題 ');
    await button('保存').trigger('click');
    await flushPromises();

    expect(wrapper.find('.inspector-head h3').text()).toBe('送った題');
    expect(titleInput().element.value).toBe('送った題');
  });

  const withOverride = (): void => {
    overrides = [
      {
        videoId: 'vid1',
        title: '既存の題',
        type: null,
        availability: null,
        memo: null,
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ];
  };
  // The override read for an open video in the list, and for one each read leaves out.
  const readOverrideOf = [
    ['in the list', () => press('公開')],
    ...leftOut.map(([name, readAgain]) => [`${name} left out of the list`, readAgain] as const),
  ] as const;

  test.each(readOverrideOf)(
    'empties the fields once the override is deleted, for an open video %s',
    async (_, readOverride) => {
      withOverride();
      await readOverride();
      expect(titleInput().element.value).toBe('既存の題');

      await button('上書きを削除').trigger('click');
      await flushPromises();

      expect(requests).toContain('DELETE /video-overrides/vid1');
      expect(wrapper.find('.inspector-head h3').text()).toBe('歌枠');
      expect(titleInput().exists()).toBe(false);
    },
  );

  test.each(readOverrideOf)(
    'empties the fields once a save turns every override off, for an open video %s',
    async (_, readOverride) => {
      withOverride();
      await readOverride();
      await wrapper.find('button[aria-label="タイトルの上書き"]').trigger('click');
      await button('保存').trigger('click');
      await flushPromises();

      expect(requests).toContain('DELETE /video-overrides/vid1');
      expect(wrapper.find('.inspector-head h3').text()).toBe('歌枠');
      expect(titleInput().exists()).toBe(false);
    },
  );

  test('sets the fields from the saved override of another row pressed', async () => {
    overrides = [
      {
        videoId: 'vid2',
        title: 'vid2 の上書き',
        type: null,
        availability: null,
        memo: 'メモ',
        updatedAt: '2026-11-29T00:00:00Z',
      },
    ];
    await typeTitle('打った題');
    await press('タイトル');
    await wrapper.find('tbody tr').trigger('click');

    expect(titleInput().element.value).toBe('vid2 の上書き');
    expect(wrapper.find<HTMLTextAreaElement>('#f-memo').element.value).toBe('メモ');
  });

  // A save or a delete on its way, and what is pressed or read meanwhile.
  test('holds the row, the search and 再読み込み while a save is on its way', async () => {
    failing = /sort=/;
    await press('公開');
    failing = null;
    page = [VIDEO, OTHER_VIDEO];
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '再読み込み')!
      .trigger('click');
    await flushPromises();
    failing = /sort=title/;
    await press('タイトル');
    failing = null;
    await typeTitle('送った題');
    holding = /^PUT /;
    await button('保存').trigger('click');
    await flushPromises();

    await wrapper.findAll('tbody tr')[1]!.trigger('click');
    expect(wrapper.find('.inspector-head h3').text()).toBe('歌枠');
    expect(wrapper.find('input[aria-label="タイトルで絞り込み"]').attributes('disabled')).toBeDefined();
    expect(button('再読み込み').attributes('disabled')).toBeDefined();
  });

  test.each([
    [
      'a save',
      async () => {
        await typeTitle('送った題');
        await button('保存').trigger('click');
      },
      /^PUT /,
      '送った題',
    ],
    ['a delete', () => button('上書きを削除').trigger('click'), /^DELETE /, '既存の題'],
  ])('keeps the open video and why %s failed, when a search during it leaves the video out', async (...args) => {
    const [, write, request, title] = args;

    overrides = [
      {
        videoId: 'vid1',
        title: '既存の題',
        type: null,
        availability: null,
        memo: null,
        updatedAt: '2026-11-29T00:00:00Z',
      },
      { videoId: 'vid2', title: 'B0', type: null, availability: null, memo: null, updatedAt: '2026-11-29T00:00:00Z' },
    ];
    await press('公開');
    // A search typed just before the write reads the list while it is on its way, and leaves vid1 out.
    await wrapper.find('input[aria-label="タイトルで絞り込み"]').setValue('雑');
    holding = request;
    failing = request;
    await write();
    await new Promise((go) => setTimeout(go, 350));
    await flushPromises();
    expect(wrapper.findAll('tbody tr').map((tr) => tr.text())).toEqual([expect.stringContaining('雑談')]);
    expect(wrapper.find('.inspector-head h3').text()).toBe('既存の題');

    await release();
    failing = null;
    expect(wrapper.find('.panel.flag').exists()).toBe(true);
    expect(titleInput().element.value).toBe(title);
  });

  // Every write on the panel, with a list read that started before it and
  // comes back while it is on its way, for the write going through and for
  // it failing. The read keeps the open video, in the list or out of it.
  describe('a list read that comes back while a write is on its way', () => {
    const SAME = {
      sort: { prepare: async () => {}, start: () => press('公開') },
      search: { prepare: async () => {}, start: () => searchFor('歌') },
      再読み込み: { prepare: reloadShown, start: () => button('再読み込み').trigger('click') },
    };
    const LEFT_OUT = {
      'search that leaves it out': { prepare: async () => {}, start: () => searchFor('雑') },
      '再読み込み that leaves it out': {
        prepare: reloadShown,
        start: async () => {
          page = [OTHER_VIDEO];
          await button('再読み込み').trigger('click');
        },
      },
    };
    const WRITES = {
      save: {
        edit: () => typeTitle('打った題'),
        go: () => button('保存').trigger('click'),
        request: /^PUT /,
        failed: () => expect(titleInput().element.value).toBe('打った題'),
        written: () => expect(titleInput().element.value).toBe('打った題'),
      },
      'save with every override off': {
        edit: () => wrapper.find('button[aria-label="タイトルの上書き"]').trigger('click'),
        go: () => button('保存').trigger('click'),
        request: /^DELETE /,
        failed: () => expect(titleInput().exists()).toBe(false),
        written: () => {
          expect(titleInput().exists()).toBe(false);
          expect(wrapper.find('.inspector-head h3').text()).toBe('歌枠');
        },
      },
      上書きを削除: {
        edit: () => memo().setValue('打ったメモ'),
        go: () => button('上書きを削除').trigger('click'),
        request: /^DELETE /,
        failed: () => {
          expect(memo().element.value).toBe('打ったメモ');
          expect(titleInput().element.value).toBe('既存の題');
        },
        written: () => {
          expect(memo().element.value).toBe('');
          expect(titleInput().exists()).toBe(false);
        },
      },
    };
    const override = (videoId: string, title: string) => ({
      videoId,
      title,
      type: null,
      availability: null,
      memo: null,
      updatedAt: '2026-11-29T00:00:00Z',
    });
    const cases = <T>(reads: Record<string, T>) =>
      Object.entries(reads).flatMap(([readName, read]) =>
        Object.entries(WRITES).flatMap(([writeName, write]) =>
          [true, false].map((ok) => [readName, writeName, ok ? 'goes through' : 'fails', read, write, ok] as const),
        ),
      );

    /** Opens vid1 with its override read, starts `read` and holds it, starts `write`, and lets the read come back first. */
    async function race(
      read: { prepare: () => Promise<void>; start: () => Promise<unknown> },
      write: (typeof WRITES)[keyof typeof WRITES],
      ok: boolean,
    ): Promise<void> {
      overrides = [override('vid1', '既存の題'), override('vid2', 'B0')];
      await press('公開');
      await read.prepare();
      await write.edit();
      holding = /^GET \/videos|^PUT |^DELETE /;
      await read.start();
      await write.go();
      await flushPromises();
      await release(/^GET \/videos/);
      if (!ok) failing = write.request;
      await release();
      failing = null;
    }

    test.each(cases({ ...SAME, ...LEFT_OUT }))(
      'keeps the open video when a %s comes back during a %s that %s',
      async (...args) => {
        const [, , , read, write, ok] = args;

        await race(read, write, ok);

        expect(wrapper.find('.inspector-head .num').text()).toBe('vid1');
        expect(wrapper.find('.panel.flag').exists()).toBe(!ok);
        if (ok) write.written();
        else write.failed();
      },
    );

    // Another screen saves a field this panel did not touch while the write is
    // on its way, and the list read gives it to the panel. Once the write goes
    // through, that field takes what is stored, not what it was given.
    const SAME_AND_HELD = {
      ...SAME,
      'sort that leaves it out': { prepare: async () => {}, start: () => press('タイトル') },
      ...LEFT_OUT,
    };
    const STORED = {
      save: {
        edit: () => memo().setValue('打ったメモ'),
        go: () => button('保存').trigger('click'),
        elsewhere: { title: '別の画面の題' },
        stored: () => {
          expect(titleInput().element.value).toBe('既存の題');
          expect(memo().element.value).toBe('打ったメモ');
        },
      },
      'save with every override off': {
        edit: () => wrapper.find('button[aria-label="タイトルの上書き"]').trigger('click'),
        go: () => button('保存').trigger('click'),
        elsewhere: { memo: '別の画面のメモ' },
        stored: () => {
          expect(titleInput().exists()).toBe(false);
          expect(memo().element.value).toBe('');
        },
      },
      上書きを削除: {
        edit: () => memo().setValue('打ったメモ'),
        go: () => button('上書きを削除').trigger('click'),
        elsewhere: { title: '別の画面の題' },
        stored: () => {
          expect(titleInput().exists()).toBe(false);
          expect(memo().element.value).toBe('');
        },
      },
    };

    test.each(
      Object.entries(SAME_AND_HELD).flatMap(([readName, read]) =>
        Object.entries(STORED).map(([writeName, write]) => [readName, writeName, read, write] as const),
      ),
    )(
      'shows what is stored once a %s brings in a save on another screen during a %s that goes through',
      async (...args) => {
        const [, , read, write] = args;

        overrides = [override('vid1', '既存の題'), override('vid2', 'B0')];
        await press('公開');
        await read.prepare();
        await write.edit();
        holding = /^GET \/videos|^PUT |^DELETE /;
        await read.start();
        await write.go();
        await flushPromises();
        overrides = [{ ...override('vid1', '既存の題'), ...write.elsewhere }, override('vid2', 'B0')];
        await release(/^GET \/videos/);
        await release();

        write.stored();
      },
    );

    // The write fails first, and the list read started before it comes back
    // after: why it failed stays on the panel (#333).
    const saveError = () => wrapper.findAll('.panel.flag h4').find((h) => h.text() === '保存できません');

    /** As `race`, with the write let go and failing before the read comes back. */
    async function failBeforeRead(
      read: { prepare: () => Promise<void>; start: () => Promise<unknown> },
      write: (typeof WRITES)[keyof typeof WRITES],
    ): Promise<void> {
      overrides = [override('vid1', '既存の題'), override('vid2', 'B0')];
      await press('公開');
      await read.prepare();
      await write.edit();
      holding = /^GET \/videos|^PUT |^DELETE /;
      await read.start();
      await write.go();
      await flushPromises();
      failing = write.request;
      await release(write.request);
      failing = null;
      expect(saveError()).toBeDefined();
      await release();
    }

    test.each(
      Object.entries(SAME_AND_HELD).flatMap(([readName, read]) =>
        Object.entries(WRITES).map(([writeName, write]) => [readName, writeName, read, write] as const),
      ),
    )('keeps why it failed when a %s comes back after a %s that failed', async (...args) => {
      const [, , read, write] = args;

      await failBeforeRead(read, write);

      expect(wrapper.find('.inspector-head .num').text()).toBe('vid1');
      expect(saveError()).toBeDefined();
      write.failed();
    });

    test('lets go of why it failed once another row is pressed', async () => {
      await failBeforeRead(SAME_AND_HELD['search that leaves it out'], WRITES.save);
      await wrapper.find('tbody tr').trigger('click');

      expect(wrapper.find('.inspector-head h3').text()).toBe('B0');
      expect(saveError()).toBeUndefined();
    });

    test.each(['保存', '上書きを削除'])('lets go of why it failed once %s is pressed again', async (label) => {
      await failBeforeRead(SAME.search, WRITES.save);
      holding = /^PUT |^DELETE /;
      await button(label).trigger('click');
      await flushPromises();

      expect(saveError()).toBeUndefined();

      // The second write failing shows why again.
      failing = /^PUT |^DELETE /;
      await release();
      failing = null;
      expect(saveError()).toBeDefined();
    });

    // ← 一覧 goes back to the list on a narrow screen: the panel's video, and
    // what was typed into it, stay as they are, and so does why it failed.
    test('keeps why it failed when the same row is opened again from the list', async () => {
      await failBeforeRead(SAME.search, WRITES.save);
      await button('← 一覧').trigger('click');
      await wrapper.find('tbody tr').trigger('click');

      expect(saveError()).toBeDefined();
      expect(titleInput().element.value).toBe('打った題');
    });
  });

  test('does not sort while a save is on its way', async () => {
    holding = /^PUT /;
    await typeTitle('別の題');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    expect(heading('タイトル').find('button').attributes('disabled')).toBeDefined();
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

  test('names the date newest first once the heading is pressed, though the history starts in that order', async () => {
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    expect(requests).toContain('GET /revisions');
    await press('日時 (JST)');
    await press('日時 (JST)');

    expect(requests).toContain('GET /revisions?sort=createdAt&dir=asc');
    expect(requests).toContain('GET /revisions?sort=createdAt&dir=desc');
    expect(heading('日時 (JST)').attributes('aria-sort')).toBe('descending');
  });

  test('keeps the heading on the order shown when the new order cannot be read', async () => {
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    failing = /sort=entity/;
    await press('entity');

    expect(heading('日時 (JST)').attributes('aria-sort')).toBe('descending');
    expect(heading('entity').attributes('aria-sort')).toBeUndefined();
  });
});
