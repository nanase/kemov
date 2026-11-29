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
 */

const showPicker = vi.fn();

/** Every request a screen made, as `METHOD /path?query` under /admin/api. */
let requests: string[];
let answers: Record<string, unknown>;

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  requests.push(request);

  const path = request.replace(/\?.*$/, '');
  const body = answers[request] ?? answers[path] ?? {};

  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
});

let wrapper: VueWrapper | null;

beforeEach(() => {
  requests = [];
  answers = {};
  wrapper = null;
  showPicker.mockReset();
  HTMLInputElement.prototype.showPicker = showPicker;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  wrapper?.unmount();
  vi.unstubAllGlobals();
  fakeFetch.mockClear();
});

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

  test('cuts the value to its month, and gives a month no day, as the precision changes', async () => {
    const { model, shown } = mountField('day', '2024-01-30');

    shown.value = 'month';
    await flushPromises();

    expect(model.value).toBe('2024-01');
    expect(input('#d').type).toBe('month');

    shown.value = 'day';
    await flushPromises();

    expect(model.value).toBe('');
    expect(input('#d').type).toBe('date');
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

  test('達成日 follows 日付の精度, and is saved in its shape', async () => {
    answers = {
      'GET /subscribers/milestones': { milestones: [MILESTONE] },
      'GET /subscribers/pending': { pending: [], changed: [], eventChanged: [], shapeOutdated: false, behind: false },
      'GET /members': { members: [{ channelId: MILESTONE.channelId, name: 'いちばん', colorKey: '#111111' }] },
      'GET /footprints/events': { events: [] },
      'POST /subscribers/source-check': { marks: [], enough: false },
    };
    wrapper = await mountPage(SubscribersPage);
    await flushPromises();

    expect(input('#m-date').type).toBe('month');
    expect(input('#m-date').value).toBe('2022-03');

    await wrapper.get('#m-date').trigger('click');

    expect(showPicker).toHaveBeenCalledOnce();

    await wrapper.get('#m-prec').setValue('day');

    expect(input('#m-date').type).toBe('date');
    expect(input('#m-date').value).toBe('');

    await wrapper.get('#m-date').setValue('2022-03-15');
    await wrapper
      .findAll('.inspector-foot button')
      .find((b) => b.text() === '保存')!
      .trigger('click');
    await flushPromises();

    const put = fakeFetch.mock.calls.find(([, init]) => init?.method === 'PUT');

    expect(JSON.parse(String(put![1]!.body))).toMatchObject({ datePrecision: 'day', reachedDate: '2022-03-15' });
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

  async function open(): Promise<void> {
    answers = { 'GET /members': { members: [MEMBER] } };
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

    await from.setValue('2026-11-01');
    await to.setValue('2026-11-29');
    await flushPromises();

    expect(requests).toContain('GET /revisions?from=2026-11-01&to=2026-11-29');
  });
});
