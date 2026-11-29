import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, ref } from 'vue';

import DateField from '@/admin/components/DateField.vue';
import FootprintsInspector from '@/admin/components/FootprintsInspector.vue';
import type { Member } from '@/admin/lib/members';
import { clearDraft } from '@/admin/lib/members-draft';
import type { SubscriberMilestone } from '@/admin/lib/subscriber-milestones';
import HistoryPage from '@/admin/pages/HistoryPage.vue';
import MembersPage from '@/admin/pages/MembersPage.vue';
import SubscribersPage from '@/admin/pages/SubscribersPage.vue';

import { mountPage } from './mount-page';

/**
 * The date fields of the admin site (#319): each is the browser's date input,
 * or its month input where only the month is known, opens its picker when
 * pressed, and keeps the value in the shape the worker takes.
 *
 * One file for the one field across four screens, rather than a test in each
 * screen's own: two of them have no mount test of their own, and what is
 * tested is the field, the same on each.
 */

const showPicker = vi.fn();
const ownShowPicker = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'showPicker');

/** Every request a screen made, as `METHOD /path?query` under /admin/api. */
let requests: string[];
let answers: Record<string, unknown>;
/** Answers that are not 200, by request. */
let refusals: Record<string, { status: number; body: unknown }>;

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  requests.push(request);

  const path = request.replace(/\?.*$/, '');
  const { status, body } = refusals[request] ?? { status: 200, body: answers[request] ?? answers[path] ?? {} };

  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
});

let wrapper: VueWrapper | null;

beforeEach(() => {
  requests = [];
  answers = {};
  refusals = {};
  wrapper = null;
  showPicker.mockReset();
  HTMLInputElement.prototype.showPicker = showPicker;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  wrapper?.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fakeFetch.mockClear();

  if (ownShowPicker === undefined) delete (HTMLInputElement.prototype as Partial<HTMLInputElement>).showPicker;
  else Object.defineProperty(HTMLInputElement.prototype, 'showPicker', ownShowPicker);
});

/** Types into `field` as a browser does while a date is only part way through: the value reads as '', and is a bad input. */
async function typePartWay(field: HTMLInputElement): Promise<void> {
  Object.defineProperty(field, 'validity', {
    configurable: true,
    get: () => ({ badInput: true, rangeOverflow: false }),
  });
  field.value = '';
  field.dispatchEvent(new Event('input'));
  await flushPromises();
  Reflect.deleteProperty(field, 'validity');
}

function lastPut(): Record<string, unknown> {
  const put = fakeFetch.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1);

  return JSON.parse(String(put![1]!.body)) as Record<string, unknown>;
}

async function press(label: string): Promise<void> {
  await wrapper!
    .findAll('.inspector-foot button')
    .find((b) => b.text() === label)!
    .trigger('click');
  await flushPromises();
}

function input(selector: string): HTMLInputElement {
  return wrapper!.get<HTMLInputElement>(selector).element;
}

describe('DateField.vue', () => {
  function mountField(precision: string | undefined, value: string) {
    const model = ref(value);
    const shown = ref(precision);

    wrapper = mount(
      defineComponent({
        render: () =>
          h(DateField, {
            id: 'd',
            'aria-label': '日付',
            modelValue: model.value,
            'onUpdate:modelValue': (next: string) => (model.value = next),
            precision: shown.value,
          }),
      }),
      { attachTo: document.body },
    );

    return { model, shown };
  }

  test('is a date input for a day, and a month input for a month, with its attributes', () => {
    mountField(undefined, '2024-01-30');

    expect(input('#d').type).toBe('date');
    expect(input('#d').value).toBe('2024-01-30');
    expect(input('#d').getAttribute('aria-label')).toBe('日付');

    wrapper!.unmount();
    mountField('month', '2024-01');

    expect(input('#d').type).toBe('month');
    expect(input('#d').value).toBe('2024-01');
  });

  test('opens the picker when pressed', async () => {
    mountField('day', '');

    await wrapper!.get('#d').trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();
  });

  test('is still typed in where the browser has no picker to open', async () => {
    showPicker.mockImplementation(() => {
      throw new DOMException('no picker', 'NotSupportedError');
    });
    const { model } = mountField('month', '');

    await wrapper!.get('#d').trigger('click');
    await wrapper!.get('#d').setValue('2024-01');

    expect(model.value).toBe('2024-01');
  });

  test('leaves the value to the screen as the precision changes', async () => {
    const { model, shown } = mountField('day', '2024-01-30');

    shown.value = 'month';
    await flushPromises();

    expect(input('#d').type).toBe('month');
    expect(model.value).toBe('2024-01-30');
  });

  test('keeps the value while a date is typed only part way', async () => {
    const { model } = mountField('day', '2024-01-30');

    await typePartWay(input('#d'));

    expect(model.value).toBe('2024-01-30');
  });

  test('takes no year past 9999, and tells a month typed as text its shape', () => {
    mountField('day', '');

    expect(input('#d').max).toBe('9999-12-31');
    expect(input('#d').hasAttribute('placeholder')).toBe(false);

    wrapper!.unmount();
    mountField('month', '');

    expect(input('#d').max).toBe('9999-12');
    expect(input('#d').placeholder).toBe('YYYY-MM');
  });
});

describe('登録者数の節目', () => {
  const MILESTONE: SubscriberMilestone = {
    milestoneId: 1,
    channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    datePrecision: 'month',
    reachedDate: '2022-03',
    subscriberCount: 50000,
    announcedBy: 'member',
    eventId: null,
    status: 'draft',
    memo: null,
    createdAt: '2024-01-10T00:00:00Z',
    updatedAt: '2024-01-10T00:00:00Z',
    version: 1,
    sources: [],
  };

  async function open(row: SubscriberMilestone): Promise<void> {
    answers = {
      'GET /subscribers/milestones': { milestones: [row] },
      'GET /subscribers/pending': { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false },
      'GET /members': { members: [{ channelId: MILESTONE.channelId, name: 'いちばん', colorKey: '#111111' }] },
      'GET /footprints/events': { events: [] },
      'POST /subscribers/source-check': { marks: [], enough: false },
    };
    wrapper = await mountPage(SubscribersPage);
    await flushPromises();
  }

  test('達成日 follows 日付の精度 as it is chosen, and is saved in its shape', async () => {
    await open(MILESTONE);

    expect(input('#m-date').type).toBe('month');
    expect(input('#m-date').value).toBe('2022-03');

    await wrapper!.get('#m-date').trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();

    await wrapper!.get('#m-prec').setValue('day');

    expect(input('#m-date').type).toBe('date');
    expect(input('#m-date').value).toBe('');

    await wrapper!.get('#m-date').setValue('2022-03-15');
    await press('保存');

    expect(lastPut()).toMatchObject({ datePrecision: 'day', reachedDate: '2022-03-15' });

    await wrapper!.get('#m-prec').setValue('month');

    expect(input('#m-date').value).toBe('2022-03');
  });

  test("keeps a typed 達成日 when a refetch brings another screen's 日付の精度 in", async () => {
    await open(MILESTONE);
    await wrapper!.get('#m-date').setValue('2022-04');

    // Another screen saves the row to the day meanwhile, and this 保存 is refused for it.
    answers['GET /subscribers/milestones'] = {
      milestones: [{ ...MILESTONE, datePrecision: 'day', reachedDate: '2022-03-15', version: 2 }],
    };
    refusals['PUT /subscribers/milestones/1'] = {
      status: 409,
      body: { error: '別の画面で変更されたため保存できませんでした', detail: 'changed', changedElsewhere: true },
    };
    await press('保存');

    expect(wrapper!.get<HTMLSelectElement>('#m-prec').element.value).toBe('day');

    delete refusals['PUT /subscribers/milestones/1'];
    await press('保存');

    expect(lastPut()).toMatchObject({ datePrecision: 'day', reachedDate: '2022-04' });
  });
});

describe('あしあと', () => {
  test('日付 follows 日付の精度', async () => {
    wrapper = await mountPage(
      defineComponent({
        render: () => h(FootprintsInspector, { event: null, members: [], pending: null, whitelist: [] }),
      }),
    );
    await flushPromises();

    expect(input('#f-date').type).toBe('date');

    await wrapper.get('#f-date').trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();

    await wrapper.get('#f-date').setValue('2024-01-30');
    await wrapper.get('#f-prec').setValue('month');

    expect(input('#f-date').type).toBe('month');
    expect(input('#f-date').value).toBe('2024-01');
  });
});

describe('メンバー', () => {
  const MEMBER: Member = {
    channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    name: 'いちばん',
    fullname: 'いちばん',
    globalname: null,
    twitter: null,
    twitch: null,
    colorKey: '#111111',
    colorSub: '#222222',
    colorLight: '#333333',
    colorBack: '#444444',
    activityStartDate: '2020-01-01',
    activityEndDate: null,
    customUrl: null,
    thumbnailUrl: null,
    fetchedAt: null,
    displayOrder: 0,
  };

  afterEach(() => clearDraft());

  async function open(member: Member = MEMBER): Promise<void> {
    answers = { 'GET /members': { members: [member] } };
    wrapper = await mountPage(MembersPage);
    await flushPromises();
    await wrapper
      .findAll('tbody tr')
      .find((tr) => tr.text().includes(MEMBER.name))!
      .trigger('click');
    await flushPromises();
  }

  test('活動開始 and 活動終了 are date fields that open their picker', async () => {
    await open();

    expect(input('#f-start').type).toBe('date');
    expect(input('#f-start').value).toBe('2020-01-01');
    expect(input('#f-end').type).toBe('date');

    await wrapper!.get('#f-end').trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();
  });

  test('says 活動中 in the label of 活動終了 while it is empty, and saves the empty field as null', async () => {
    await open();

    const label = () => wrapper!.get('label[for="f-end"]').text();

    expect(label()).toBe('活動終了活動中');

    await wrapper!.get('#f-end').setValue('2025-03-31');

    expect(label()).toBe('活動終了');

    await wrapper!.get('#f-end').setValue('');

    expect(label()).toBe('活動終了活動中');

    await wrapper!
      .findAll('.inspector-foot button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    const put = fakeFetch.mock.calls.find(([, init]) => init?.method === 'PUT');

    expect(JSON.parse(String(put![1]!.body))).toMatchObject({ activityEndDate: null });
  });

  test('keeps 活動終了 while it is typed again only part way, rather than taking it for 活動中', async () => {
    await open({ ...MEMBER, activityEndDate: '2025-03-31' });
    await typePartWay(input('#f-end'));

    expect(wrapper!.get('label[for="f-end"]').text()).toBe('活動終了');

    await press('保存');

    expect(lastPut()).toMatchObject({ activityEndDate: '2025-03-31' });
  });
});

describe('版の履歴', () => {
  test('開始日 and 終了日 are date fields, shown as a range, that narrow the list', async () => {
    answers = { 'GET /revisions': { revisions: [] }, 'GET /publications': { publications: [] } };
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    const from = wrapper.get<HTMLInputElement>('.toolbar input[aria-label="開始日"]');
    const to = wrapper.get<HTMLInputElement>('.toolbar input[aria-label="終了日"]');

    expect(from.element.type).toBe('date');
    expect(to.element.type).toBe('date');
    expect(wrapper.get('.toolbar .date-range').text()).toBe('〜');

    await from.trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    requests = [];

    // A year typed digit by digit makes a whole date of each.
    for (const year of ['0002', '0020', '0202', '2026']) await from.setValue(`${year}-11-01`);
    await to.setValue('2026-11-29');
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();

    expect(requests.filter((r) => r.startsWith('GET /revisions'))).toEqual([
      'GET /revisions?from=2026-11-01&to=2026-11-29',
    ]);
  });

  test('asks nothing while a date is typed only part way', async () => {
    answers = { 'GET /revisions': { revisions: [] }, 'GET /publications': { publications: [] } };
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    const from = wrapper.get<HTMLInputElement>('.toolbar input[aria-label="開始日"]');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    await from.setValue('2026-11-01');
    await vi.advanceTimersByTimeAsync(500);
    requests = [];

    await typePartWay(from.element);
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();

    expect(requests).toEqual([]);
  });

  /** Opens 版の履歴 with fake timers running, and forgets the requests of opening it. */
  async function openHistory(): Promise<void> {
    answers = { 'GET /revisions': { revisions: [] }, 'GET /publications': { publications: [] } };
    wrapper = await mountPage(HistoryPage);
    await flushPromises();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    requests = [];
  }

  function entityHeading() {
    return wrapper!.findAll('thead th').find((th) => th.text().replace(/[▲▼]/g, '') === 'entity')!;
  }

  async function pressEntity(): Promise<void> {
    await entityHeading().find('button').trigger('click');
    await flushPromises();
  }

  async function typeFrom(date: string): Promise<void> {
    await wrapper!.get('.toolbar input[aria-label="開始日"]').setValue(date);
  }

  async function waitOut(): Promise<void> {
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();
  }

  const REFUSED = { status: 500, body: { error: '読み込みに失敗しました', detail: 'down' } };

  // The four orders a heading and a date can come in while the date waits to be read.
  test('sends a date still waiting with the heading pressed, in one request', async () => {
    await openHistory();
    await typeFrom('2026-11-01');
    await pressEntity();
    await waitOut();

    expect(requests).toEqual(['GET /revisions?from=2026-11-01&sort=entity&dir=asc']);
    expect(entityHeading().attributes('aria-sort')).toBe('ascending');
  });

  test('puts the order back when that one request is refused, and sends nothing more', async () => {
    await openHistory();
    refusals['GET /revisions?from=2026-11-01&sort=entity&dir=asc'] = REFUSED;
    await typeFrom('2026-11-01');
    await pressEntity();
    await waitOut();

    expect(requests).toEqual(['GET /revisions?from=2026-11-01&sort=entity&dir=asc']);
    expect(entityHeading().attributes('aria-sort')).toBeUndefined();
  });

  test('reads a date in the order pressed before it was refused, as it was before it was pressed', async () => {
    await openHistory();
    refusals['GET /revisions?sort=entity&dir=asc'] = REFUSED;
    await pressEntity();
    await typeFrom('2026-11-01');
    await waitOut();

    expect(requests).toEqual(['GET /revisions?sort=entity&dir=asc', 'GET /revisions?from=2026-11-01']);
    expect(entityHeading().attributes('aria-sort')).toBeUndefined();
  });

  // #322's sort and these dates together: a date read keeps the order pressed.
  test('keeps the order a heading was pressed for when a date narrows the list', async () => {
    answers = { 'GET /revisions': { revisions: [] }, 'GET /publications': { publications: [] } };
    wrapper = await mountPage(HistoryPage);
    await flushPromises();

    await wrapper
      .findAll('thead th')
      .find((th) => th.text().replace(/[▲▼]/g, '') === 'entity')!
      .find('button')
      .trigger('click');
    await flushPromises();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    requests = [];
    await wrapper.get('.toolbar input[aria-label="開始日"]').setValue('2026-11-01');
    await vi.advanceTimersByTimeAsync(500);
    await flushPromises();

    expect(requests).toEqual(['GET /revisions?from=2026-11-01&sort=entity&dir=asc']);
  });
});
