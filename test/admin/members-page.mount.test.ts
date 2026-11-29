import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import type { Router } from 'vue-router';

import { MEMBER_TEXT, type Member } from '@/admin/lib/members';
import { clearDraft } from '@/admin/lib/members-draft';
import { toastMessage } from '@/admin/lib/toast';
import MembersPage from '@/admin/pages/MembersPage.vue';

import { mountPage } from './mount-page';

/**
 * MembersPage.vue while a request is under way (#292, #296, #315): nothing
 * changes what the edit panel shows or starts another request until it is
 * answered, and everything does again once it is. Reading the list counts too,
 * except that a row can still be moved. The toast after a save or a 削除 also
 * says whether the read of the list that follows it failed.
 *
 * A button is stopped twice: it is disabled, and its handler returns. A
 * disabled button gets no click, here as in a browser, so each test that
 * presses one checks that it is disabled and then presses it with the
 * attribute taken off, for the handler's own refusal to be what is seen.
 */

function member(channelId: string, name: string, displayOrder: number): Member {
  return {
    channelId,
    name,
    fullname: name,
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
    displayOrder,
  };
}

const FIRST = member('UCaaaaaaaaaaaaaaaaaaaaaa', 'いちばん', 0);
const SECOND = member('UCbbbbbbbbbbbbbbbbbbbbbb', 'にばん', 1);
const THIRD = member('UCcccccccccccccccccccccc', 'さんばん', 2);

/** Not on the server: added on the screen, and refused by the list's 保存 in the test that needs that. */
const ADDED = { channelId: 'UCdddddddddddddddddddddd', name: 'ついか' };

/** What is typed over the first member's 名前 before a request starts. */
const TYPED = `${FIRST.name}（直した）`;

/** Every request the page made, as `METHOD /path` under /admin/api. */
let requests: string[];
/** The request the server holds unanswered until `answerHeld`. */
let held: string;
let release: () => void;
/** What the list's 保存 is answered with. */
let listSaveAnswer: { status: number; body: unknown };
/** Whether reading the list fails: set by the tests of a read that fails after a save. */
let readFails: boolean;
let wrapper: VueWrapper;

function answerFor(request: string): { status: number; body: unknown } {
  if (request === 'GET /members') {
    return readFails
      ? { status: 500, body: { error: '一覧を読めません' } }
      : { status: 200, body: { members: [FIRST, SECOND, THIRD] } };
  }
  if (request === 'PUT /members') return listSaveAnswer;
  if (request.startsWith('GET /channel-lookup/')) {
    return { status: 200, body: { channelId: ADDED.channelId, title: ADDED.name, iconDataUrl: null } };
  }

  return { status: 200, body: {} };
}

const fakeFetch = vi.fn<typeof fetch>(async (input, init) => {
  const request = `${init?.method ?? 'GET'} ${String(input).replace(/^\/admin\/api/, '')}`;

  requests.push(request);

  if (request === held) await new Promise<void>((resolve) => (release = resolve));

  const { status, body } = answerFor(request);

  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
});

/** Says yes to 変更を破棄しますか, so that a test can see whether it was asked. */
const fakeConfirm = vi.fn(() => true);

function row(name: string): DOMWrapper<HTMLTableRowElement> {
  const found = wrapper.findAll<HTMLTableRowElement>('tbody tr').find((tr) => tr.text().includes(name));

  if (found === undefined) throw new Error(`no row for ${name}`);

  return found;
}

/** The member the edit panel shows: the row marked chosen, and the panel's own 名前. */
function shown(): { row: string; field: string } {
  return {
    row: wrapper.get('tbody tr[aria-selected="true"]').text(),
    field: wrapper.get<HTMLInputElement>('#f-name').element.value,
  };
}

/** The members' names in the order the rows show them. */
function order(): string[] {
  const names = [FIRST.name, SECOND.name, THIRD.name, ADDED.name];

  return wrapper.findAll('tbody tr').map((tr) => names.find((name) => tr.text().includes(name)) ?? tr.text());
}

function moveButton(name: string, way: '上' | '下'): DOMWrapper<HTMLButtonElement> {
  const found = wrapper.find<HTMLButtonElement>(`button[aria-label="${name}を${way}へ移動"]`);

  if (!found.exists()) throw new Error(`no ${way} button for ${name}`);

  return found;
}

function button(within: string, label: string): DOMWrapper<HTMLButtonElement> {
  const found = wrapper.findAll<HTMLButtonElement>(`${within} button`).find((b) => b.text() === label);

  if (found === undefined) throw new Error(`no button ${label} in ${within}`);

  return found;
}

/** Presses `target` with its `disabled` taken off: what its handler does when a click does reach it. */
async function pressPastDisabled(target: DOMWrapper<HTMLButtonElement>): Promise<void> {
  target.element.disabled = false;
  await target.trigger('click');
  await flushPromises();
}

/** Answers the request the server holds, and what the page asks after it. The same request is not held again. */
async function answerHeld(): Promise<void> {
  held = '';
  release();
  await flushPromises();
}

/** Moves a row, so that 元に戻す and the list's 保存 are on the toolbar. */
async function moveARow(): Promise<void> {
  await wrapper.get(`button[aria-label="${SECOND.name}を下へ移動"]`).trigger('click');
}

/**
 * Adds a member, types over the first one, and has the list's 保存 refused
 * about the added member: the banner with 該当の行を表示 is left over the list,
 * as moving to the added member would lose what is typed.
 */
async function leaveRowErrorBanner(): Promise<void> {
  await button('.toolbar', '＋ メンバーを追加').trigger('click');
  await wrapper.get('#f-cid').setValue(ADDED.channelId);
  await flushPromises();
  await wrapper.get('#f-name').setValue(ADDED.name);
  await wrapper.get('.inspector-foot button.primary').trigger('click');
  await row(FIRST.name).trigger('click');
  await wrapper.get('#f-name').setValue(TYPED);

  listSaveAnswer = { status: 400, body: { error: '誤りがあります', channelId: ADDED.channelId } };
  await button('.toolbar', '保存').trigger('click');
  await flushPromises();
}

/** The requests that make `busy`, each with what presses it for the first member. */
const BUSY = [
  {
    name: 'a row’s 保存',
    request: `PUT /members/${FIRST.channelId}`,
    press: () => wrapper.get('.inspector-foot button.primary').trigger('click'),
  },
  {
    name: 'a 削除',
    request: `DELETE /members/${FIRST.channelId}`,
    press: async () => {
      await button('.inspector-foot', '削除').trigger('click');
      await button('.inspector-foot', '削除を確定').trigger('click');
    },
  },
  {
    name: 'the list’s 保存',
    request: 'PUT /members',
    press: () => button('.toolbar', '保存').trigger('click'),
  },
];

type Busy = (typeof BUSY)[number];

/**
 * Starts `busy`'s request, which the server holds, with a row moved and the
 * first member's 名前 typed over: an unsaved list, and typing that 変更を破棄
 * would be asked about.
 */
async function start(busy: Busy): Promise<void> {
  await moveARow();
  await wrapper.get('#f-name').setValue(TYPED);
  held = busy.request;
  await busy.press();
  await flushPromises();

  expect(requests.at(-1)).toBe(busy.request);
}

/** Nothing has moved: the first member is shown as typed, the list is unsaved, nobody was asked to discard. */
function expectUnmoved(): void {
  expect(shown()).toEqual({ row: expect.stringContaining(FIRST.name), field: TYPED });
  expect(wrapper.get('.toolbar').text()).toContain('未保存');
  expect(fakeConfirm).not.toHaveBeenCalled();
}

beforeEach(async () => {
  requests = [];
  held = '';
  release = () => {
    throw new Error('no request is held');
  };
  listSaveAnswer = { status: 200, body: {} };
  readFails = false;
  toastMessage.value = null;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', fakeConfirm);

  wrapper = await mountPage(MembersPage);
  await flushPromises();
});

afterEach(() => {
  wrapper.unmount();
  // Module state, which outlives the page: the next test starts with no unsaved list.
  clearDraft();
  vi.unstubAllGlobals();
  fakeFetch.mockClear();
  fakeConfirm.mockClear();
});

describe.each(BUSY)('MembersPage.vue while $name is under way', (busy) => {
  test('the edit panel cannot be typed in, and can be again once it is answered', async () => {
    await start(busy);

    expect(wrapper.get('.inspector').attributes('inert')).toBeDefined();

    await answerHeld();

    expect(wrapper.get('.inspector').attributes('inert')).toBeUndefined();
  });

  test.each([
    ['a click', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('click')],
    ['Enter', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('keydown', { key: 'Enter' })],
    ['Space', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('keydown', { key: ' ' })],
  ])('%s on another row keeps the first member, and chooses the row once it is answered', async (_, press) => {
    await start(busy);
    await press(row(SECOND.name));

    expectUnmoved();
    expect(requests).toEqual(['GET /members', busy.request]);

    await answerHeld();
    await press(row(SECOND.name));

    expect(shown()).toEqual({ row: expect.stringContaining(SECOND.name), field: SECOND.name });
  });

  // What each button does, told apart from its doing nothing.
  test.each([
    ['再読み込み', () => expect(requests.filter((r) => r === 'GET /members')).toHaveLength(3)],
    ['元に戻す', () => expect(wrapper.get('.toolbar').text()).not.toContain('未保存')],
    ['保存', () => expect(requests.slice(-2)).toEqual(['PUT /members', 'GET /members'])],
    ['＋ メンバーを追加', () => expect(wrapper.get('.inspector h3').text()).toBe('新しいメンバー')],
  ])('the toolbar’s %s is refused, and does what it does once it is answered', async (label, expectItRan) => {
    await start(busy);

    expect(button('.toolbar', label).element.disabled).toBe(true);

    await pressPastDisabled(button('.toolbar', label));

    expectUnmoved();
    expect(requests).toEqual(['GET /members', busy.request]);

    await answerHeld();
    // The list's 保存 has kept the moved row by then; one more move brings 元に戻す and 保存 back.
    await moveARow();
    await button('.toolbar', label).trigger('click');
    await flushPromises();

    expectItRan();
  });

  // The first move made by `start` leaves さんばん in the middle, where both its buttons would work.
  test('a row’s ↑↓ are refused, and move the row once it is answered', async () => {
    await start(busy);

    const before = order();

    expect(before.indexOf(THIRD.name)).toBe(1);
    expect(moveButton(THIRD.name, '上').element.disabled).toBe(true);
    expect(moveButton(THIRD.name, '下').element.disabled).toBe(true);

    // Checked after each press: ↑ and then ↓ would put the row back where it was.
    await pressPastDisabled(moveButton(THIRD.name, '上'));

    expect(order()).toEqual(before);

    await pressPastDisabled(moveButton(THIRD.name, '下'));

    expect(order()).toEqual(before);

    await answerHeld();

    const at = order().indexOf(THIRD.name);

    await moveButton(THIRD.name, '上').trigger('click');

    expect(order().indexOf(THIRD.name)).toBe(at - 1);
  });
});

// The list's 保存 is left out: it clears the banner as it starts.
describe.each(BUSY.slice(0, 2))('MembersPage.vue while $name is under way over the 該当の行を表示 banner', (busy) => {
  test('該当の行を表示 is refused, and shows the added member once it is answered', async () => {
    await leaveRowErrorBanner();
    await start(busy);

    const before = [...requests];

    expect(button('.panel', '該当の行を表示').element.disabled).toBe(true);

    await pressPastDisabled(button('.panel', '該当の行を表示'));

    expect(shown()).toEqual({ row: expect.stringContaining(FIRST.name), field: TYPED });
    expect(fakeConfirm).not.toHaveBeenCalled();
    expect(requests).toEqual(before);

    await answerHeld();
    await button('.panel', '該当の行を表示').trigger('click');
    await flushPromises();

    expect(shown()).toEqual({ row: expect.stringContaining(ADDED.name), field: ADDED.name });
    expect(wrapper.text()).not.toContain('該当の行を表示');
  });
});

describe('MembersPage.vue while the list is being read', () => {
  test('再読み込み is refused and the edit panel cannot be typed in, until the list is read', async () => {
    held = 'GET /members';
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(wrapper.get('.inspector').attributes('inert')).toBeDefined();
    expect(button('.toolbar', '再読み込み').element.disabled).toBe(true);

    await pressPastDisabled(button('.toolbar', '再読み込み'));

    expect(requests).toEqual(['GET /members', 'GET /members']);

    await answerHeld();

    expect(wrapper.get('.inspector').attributes('inert')).toBeUndefined();
    expect(button('.toolbar', '再読み込み').element.disabled).toBe(false);
  });
});

// #320: the page is loaded again from another screen too, when a screen's file a deploy replaced cannot be read.
describe('MembersPage.vue’s unsaved list, once another screen is open', () => {
  let router: Router;

  beforeEach(async () => {
    wrapper.unmount();
    wrapper = await mountPage(MembersPage, {
      routes: [{ path: '/elsewhere', component: { render: () => null } }],
      setUp: (r) => (router = r),
    });
    await flushPromises();
  });

  /** Whether closing the tab or loading the page again has the browser ask first. */
  function unloadAsked(): boolean {
    const unload = new Event('beforeunload', { cancelable: true });

    window.dispatchEvent(unload);

    return unload.defaultPrevented;
  }

  test('the browser still asks before the page is closed or loaded again', async () => {
    await moveARow();
    await router.push('/elsewhere');

    expect(wrapper.find('.toolbar').exists()).toBe(false);
    expect(unloadAsked()).toBe(true);
  });

  test('with nothing moved, it does not', async () => {
    await router.push('/elsewhere');

    expect(unloadAsked()).toBe(false);
  });
});

describe('MembersPage.vue while the list is being read, with a row moved', () => {
  /** Moves a row, then presses 再読み込み with the list's answer held. */
  async function startReading(): Promise<void> {
    await moveARow();
    held = 'GET /members';
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(requests).toEqual(['GET /members', 'GET /members']);
  }

  /** Nothing has moved: the first member is shown, the list is still unsaved, and no request was added. */
  function expectUnmovedWhileReading(): void {
    expect(shown()).toEqual({ row: expect.stringContaining(FIRST.name), field: FIRST.name });
    expect(wrapper.get('.toolbar').text()).toContain('未保存');
    expect(requests).toEqual(['GET /members', 'GET /members']);
  }

  test.each([
    ['元に戻す', () => expect(wrapper.get('.toolbar').text()).not.toContain('未保存')],
    ['保存', () => expect(requests.slice(-2)).toEqual(['PUT /members', 'GET /members'])],
    ['＋ メンバーを追加', () => expect(wrapper.get('.inspector h3').text()).toBe('新しいメンバー')],
  ])('the toolbar’s %s is refused, and does what it does once the list is read', async (label, expectItRan) => {
    await startReading();

    expect(button('.toolbar', label).element.disabled).toBe(true);

    await pressPastDisabled(button('.toolbar', label));

    expectUnmovedWhileReading();

    await answerHeld();
    await button('.toolbar', label).trigger('click');
    await flushPromises();

    expectItRan();
  });

  test.each([
    ['a click', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('click')],
    ['Enter', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('keydown', { key: 'Enter' })],
    ['Space', (tr: DOMWrapper<HTMLTableRowElement>) => tr.trigger('keydown', { key: ' ' })],
  ])('%s on another row keeps the first member, and chooses the row once the list is read', async (_, press) => {
    await startReading();
    await press(row(THIRD.name));
    await flushPromises();

    expectUnmovedWhileReading();

    await answerHeld();
    await press(row(THIRD.name));

    expect(shown()).toEqual({ row: expect.stringContaining(THIRD.name), field: THIRD.name });
  });

  test('a row’s ↑↓ still move it, and the moved order is kept once the list is read', async () => {
    await startReading();
    await moveButton(THIRD.name, '上').trigger('click');

    expect(order()).toEqual([THIRD.name, FIRST.name, SECOND.name]);

    await answerHeld();

    expect(order()).toEqual([THIRD.name, FIRST.name, SECOND.name]);
  });

  // The edit panel is inert meanwhile, so no click reaches these in a browser; pressed here, their handlers refuse.
  test.each([
    ['保存', () => wrapper.get('.inspector-foot button.primary').trigger('click')],
    [
      '削除を確定',
      async () => {
        await button('.inspector-foot', '削除').trigger('click');
        await button('.inspector-foot', '削除を確定').trigger('click');
      },
    ],
  ])('the edit panel’s %s sends nothing', async (_, press) => {
    await startReading();
    await press();
    await flushPromises();

    expectUnmovedWhileReading();
  });
});

describe('MembersPage.vue while the list is being read over the 該当の行を表示 banner', () => {
  test('該当の行を表示 is refused, and shows the added member once the list is read', async () => {
    await leaveRowErrorBanner();
    held = 'GET /members';
    // Asks about what is typed over the first member, and is told yes.
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(requests.at(-1)).toBe('GET /members');
    expect(button('.panel', '該当の行を表示').element.disabled).toBe(true);

    await pressPastDisabled(button('.panel', '該当の行を表示'));

    expect(shown()).toEqual({ row: expect.stringContaining(FIRST.name), field: FIRST.name });

    await answerHeld();
    await button('.panel', '該当の行を表示').trigger('click');
    await flushPromises();

    expect(shown()).toEqual({ row: expect.stringContaining(ADDED.name), field: ADDED.name });
  });
});

/** A save or a 削除 that the server takes, followed by a read of the list. */
const WRITES = [
  {
    name: 'a row’s 保存',
    press: async () => {
      await wrapper.get('#f-name').setValue(TYPED);
      await wrapper.get('.inspector-foot button.primary').trigger('click');
    },
    done: '保存しました',
    readFailed: MEMBER_TEXT.savedReadFailed,
  },
  {
    name: 'the list’s 保存',
    press: async () => {
      await moveARow();
      await button('.toolbar', '保存').trigger('click');
    },
    done: '保存しました',
    readFailed: MEMBER_TEXT.savedReadFailed,
  },
  {
    name: 'a 削除',
    press: async () => {
      await button('.inspector-foot', '削除').trigger('click');
      await button('.inspector-foot', '削除を確定').trigger('click');
    },
    done: MEMBER_TEXT.removed,
    readFailed: MEMBER_TEXT.removedReadFailed,
  },
];

describe.each(WRITES)('MembersPage.vue after $name', (write) => {
  test('says it is done once the list is read again', async () => {
    await write.press();
    await flushPromises();

    expect(toastMessage.value).toBe(write.done);
    expect(wrapper.text()).not.toContain('読み込みに失敗しました');
  });

  test('says the list could not be read when reading it again fails', async () => {
    readFails = true;
    await write.press();
    await flushPromises();

    expect(requests.at(-1)).toBe('GET /members');
    expect(toastMessage.value).toBe(write.readFailed);
    expect(wrapper.text()).toContain('読み込みに失敗しました');
  });
});
