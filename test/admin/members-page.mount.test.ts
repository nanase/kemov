import { flushPromises, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import type { Router } from 'vue-router';

import { MEMBER_TEXT, type Member } from '@/admin/lib/members';
import { clearDraft, draft, listSave } from '@/admin/lib/members-draft';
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
 * And what the screen shows when a read fails or a member is gone (#323): the
 * list and the edit panel are what a save or a 削除 sent even when the read
 * after it fails, a 404 takes the member out, a list never read is not shown
 * as empty, and a list 保存 is not sent again from the screen opened anew.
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
/** What reading the list is answered with while it does not fail. */
let serverMembers: Member[];
/** Answers that replace the usual one, by request: a 404 for a member another screen deleted. */
let answers: Record<string, { status: number; body: unknown }>;
let wrapper: VueWrapper;

function answerFor(request: string): { status: number; body: unknown } {
  const answer = answers[request];

  if (answer !== undefined) return answer;
  if (request === 'GET /members') {
    return readFails
      ? { status: 500, body: { error: '一覧を読めません' } }
      : { status: 200, body: { members: serverMembers } };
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
  serverMembers = [FIRST, SECOND, THIRD];
  answers = {};
  toastMessage.value = null;
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal('confirm', fakeConfirm);

  wrapper = await mountPage(MembersPage);
  await flushPromises();
});

afterEach(() => {
  wrapper.unmount();
  // Module state, which outlives the page: the next test starts with no unsaved list, and no list 保存 under way.
  clearDraft();
  listSave.value = null;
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

    // Where さんばん is by then depends on the answer: a 削除 takes the first member out, a list save puts the saved order back.
    const at = order().indexOf(THIRD.name);
    const delta = at === 0 ? 1 : -1;

    await moveButton(THIRD.name, delta === 1 ? '下' : '上').trigger('click');

    expect(order().indexOf(THIRD.name)).toBe(at + delta);
  });

  // The edit panel is inert meanwhile, so no click reaches its buttons in a browser; they are stopped twice all the same.
  test('the edit panel’s 保存 is disabled', async () => {
    await start(busy);

    const foot = busy.name === 'a 削除' ? '削除を確定' : '保存';

    expect(button('.inspector-foot', foot).element.disabled).toBe(true);
  });

  test('the edit panel’s ← 一覧 is refused, and goes back to the list once it is answered', async () => {
    await row(FIRST.name).trigger('click');
    await start(busy);

    expect(wrapper.get('.main').classes()).toContain('detail');
    expect(button('.inspector-foot', '← 一覧').element.disabled).toBe(true);

    await pressPastDisabled(button('.inspector-foot', '← 一覧'));

    expect(wrapper.get('.main').classes()).toContain('detail');
    expect(fakeConfirm).not.toHaveBeenCalled();

    await answerHeld();
    await row(SECOND.name).trigger('click');
    await button('.inspector-foot', '← 一覧').trigger('click');

    expect(wrapper.get('.main').classes()).not.toContain('detail');
  });

  if (busy.name === 'a 削除') {
    test('the edit panel’s キャンセル is refused', async () => {
      await start(busy);

      expect(button('.inspector-foot', MEMBER_TEXT.removeCancel).element.disabled).toBe(true);

      await pressPastDisabled(button('.inspector-foot', MEMBER_TEXT.removeCancel));

      expect(button('.inspector-foot', MEMBER_TEXT.removeConfirm).exists()).toBe(true);
    });
  } else {
    test('the edit panel’s 削除 is refused, and asks to confirm once it is answered', async () => {
      await start(busy);

      expect(button('.inspector-foot', MEMBER_TEXT.remove).element.disabled).toBe(true);

      await pressPastDisabled(button('.inspector-foot', MEMBER_TEXT.remove));

      expect(wrapper.get('.inspector-foot').text()).not.toContain(MEMBER_TEXT.removeConfirm);

      await answerHeld();
      await button('.inspector-foot', MEMBER_TEXT.remove).trigger('click');

      expect(wrapper.get('.inspector-foot').text()).toContain(MEMBER_TEXT.removeConfirm);
    });
  }
});

/** Opens 「新しいメンバー」 and fills it in with `ADDED`, its channel_id looked up. */
async function fillNewMember(): Promise<void> {
  await button('.toolbar', '＋ メンバーを追加').trigger('click');
  await wrapper.get('#f-cid').setValue(ADDED.channelId);
  await flushPromises();
  await wrapper.get('#f-name').setValue(ADDED.name);
}

/** Puts `ADDED` at the end of the list, where it is chosen: unsaved, as 一覧に追加 leaves it. */
async function addToTheList(): Promise<void> {
  await fillNewMember();
  await button('.inspector-foot', MEMBER_TEXT.addToList).trigger('click');
}

describe('MembersPage.vue’s 一覧に追加 while the list is in flight', () => {
  test.each([
    [
      'the list’s 保存',
      async () => {
        await moveARow();
        await fillNewMember();
        held = 'PUT /members';
        await button('.toolbar', '保存').trigger('click');
        await flushPromises();

        expect(requests.at(-1)).toBe('PUT /members');
      },
    ],
    [
      'a read of the list',
      // 再読み込み would clear a form that is filled in, so the form is filled in while the list is read.
      async () => {
        await button('.toolbar', '＋ メンバーを追加').trigger('click');
        held = 'GET /members';
        await button('.toolbar', '再読み込み').trigger('click');
        await flushPromises();

        expect(requests.at(-1)).toBe('GET /members');

        await wrapper.get('#f-cid').setValue(ADDED.channelId);
        await flushPromises();
        await wrapper.get('#f-name').setValue(ADDED.name);
      },
    ],
  ])('is refused while %s is under way, and adds the member once it is answered', async (_, start) => {
    await start();

    expect(button('.inspector-foot', MEMBER_TEXT.addToList).element.disabled).toBe(true);

    await pressPastDisabled(button('.inspector-foot', MEMBER_TEXT.addToList));

    expect(wrapper.get('.inspector h3').text()).toBe(MEMBER_TEXT.addHeading);
    expect(order()).not.toContain(ADDED.name);

    await answerHeld();
    await button('.inspector-foot', MEMBER_TEXT.addToList).trigger('click');

    expect(order()).toContain(ADDED.name);
  });
});

describe('MembersPage.vue’s 削除 of an added row while the list is in flight', () => {
  test('is refused while the list’s 保存 is under way', async () => {
    await addToTheList();
    held = 'PUT /members';
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();

    expect(button('.inspector-foot', MEMBER_TEXT.removeAdded).element.disabled).toBe(true);

    await pressPastDisabled(button('.inspector-foot', MEMBER_TEXT.removeAdded));

    expect(order()).toContain(ADDED.name);
    expect(shown()).toEqual({ row: expect.stringContaining(ADDED.name), field: ADDED.name });

    await answerHeld();
  });

  test('is refused while the list is read, and takes the row out once it is', async () => {
    await addToTheList();
    held = 'GET /members';
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(button('.inspector-foot', MEMBER_TEXT.removeAdded).element.disabled).toBe(true);

    await pressPastDisabled(button('.inspector-foot', MEMBER_TEXT.removeAdded));

    expect(order()).toContain(ADDED.name);

    await answerHeld();
    await button('.inspector-foot', MEMBER_TEXT.removeAdded).trigger('click');

    expect(order()).not.toContain(ADDED.name);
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
  // 削除を確定 is asked for before the read starts: 削除 itself is refused while it is under way.
  test.each([
    ['保存', async () => {}],
    ['削除を確定', () => button('.inspector-foot', '削除').trigger('click')],
  ])('the edit panel’s %s sends nothing', async (label, before) => {
    await before();
    await startReading();
    await pressPastDisabled(button('.inspector-foot', label));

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
    /** The fields as typed, with nothing left unsaved: choosing another row asks nothing. */
    expectSent: async () => {
      expect(shown()).toEqual({ row: expect.stringContaining(TYPED), field: TYPED });
      expect(wrapper.get('.inspector-head').text()).not.toContain('未保存');

      await row(SECOND.name).trigger('click');

      expect(fakeConfirm).not.toHaveBeenCalled();
      expect(shown()).toEqual({ row: expect.stringContaining(SECOND.name), field: SECOND.name });
    },
  },
  {
    name: 'the list’s 保存',
    press: async () => {
      await addToTheList();
      await moveARow();
      await button('.toolbar', '保存').trigger('click');
    },
    done: '保存しました',
    readFailed: MEMBER_TEXT.savedReadFailed,
    /** The added row and the moved order, both saved. */
    expectSent: () => {
      expect(order()).toEqual([FIRST.name, THIRD.name, SECOND.name, ADDED.name]);
      expect(wrapper.get('.toolbar').text()).not.toContain('未保存');
      expect(row(ADDED.name).text()).not.toContain('未保存');
    },
  },
  {
    name: 'a 削除',
    press: async () => {
      await button('.inspector-foot', '削除').trigger('click');
      await button('.inspector-foot', '削除を確定').trigger('click');
    },
    done: MEMBER_TEXT.removed,
    readFailed: MEMBER_TEXT.removedReadFailed,
    /** The deleted member gone from the list. */
    expectSent: () => {
      expect(order()).toEqual([SECOND.name, THIRD.name]);
    },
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

  // #323: the list and the edit panel are what was sent, not what was read before it.
  test('shows what was sent when reading the list again fails', async () => {
    readFails = true;
    await write.press();
    await flushPromises();

    await write.expectSent();
  });
});

describe('MembersPage.vue once a row’s 保存 was taken and the read after it failed', () => {
  test('a later read that differs from what was sent is the one shown', async () => {
    readFails = true;
    await wrapper.get('#f-name').setValue(TYPED);
    await wrapper.get('.inspector-foot button.primary').trigger('click');
    await flushPromises();

    readFails = false;
    serverMembers = [{ ...FIRST, name: 'べつの名前' }, SECOND, THIRD];
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(fakeConfirm).not.toHaveBeenCalled();
    expect(shown()).toEqual({ row: expect.stringContaining('べつの名前'), field: 'べつの名前' });
  });
});

/** The first member's 保存 and 削除, each refused with a 404: another screen deleted the member. */
const GONE = [
  {
    name: 'a row’s 保存',
    request: `PUT /members/${FIRST.channelId}`,
    press: async () => {
      await wrapper.get('#f-name').setValue(TYPED);
      await wrapper.get('.inspector-foot button.primary').trigger('click');
    },
    toast: MEMBER_TEXT.goneOnSave,
  },
  {
    name: 'a 削除',
    request: `DELETE /members/${FIRST.channelId}`,
    press: async () => {
      await button('.inspector-foot', '削除').trigger('click');
      await button('.inspector-foot', '削除を確定').trigger('click');
    },
    toast: MEMBER_TEXT.goneOnRemove,
  },
];

describe.each(GONE)('MembersPage.vue when $name is refused with a 404', (gone) => {
  beforeEach(() => {
    answers[gone.request] = { status: 404, body: { error: 'このメンバーが見つかりません' } };
  });

  test('reads the list again, which no longer has the member', async () => {
    serverMembers = [SECOND, THIRD];
    await gone.press();
    await flushPromises();

    expect(requests.slice(-2)).toEqual([gone.request, 'GET /members']);
    expect(order()).toEqual([SECOND.name, THIRD.name]);
    expect(shown()).toEqual({ row: expect.stringContaining(SECOND.name), field: SECOND.name });
    expect(toastMessage.value).toBe(gone.toast);
  });

  test('takes the member out of the list even when reading it again fails', async () => {
    readFails = true;
    await gone.press();
    await flushPromises();

    expect(requests.at(-1)).toBe('GET /members');
    expect(order()).toEqual([SECOND.name, THIRD.name]);
    expect(toastMessage.value).toBe(gone.toast);
    expect(wrapper.text()).toContain('読み込みに失敗しました');
  });
});

describe('MembersPage.vue before the list has been read', () => {
  /** Opens the screen again, with the list's first read failing, and with an unsaved order when `moved`. */
  async function openUnread(moved: boolean): Promise<void> {
    wrapper.unmount();
    requests = [];
    readFails = true;
    if (moved) draft.order = [SECOND.channelId, FIRST.channelId, THIRD.channelId];
    wrapper = await mountPage(MembersPage);
    await flushPromises();
  }

  test('shows no count while the first read is under way', async () => {
    wrapper.unmount();
    held = 'GET /members';
    wrapper = await mountPage(MembersPage);
    await flushPromises();

    expect(wrapper.get('.toolbar').text()).not.toContain('人');

    await answerHeld();

    expect(wrapper.get('.toolbar').text()).toContain('3 人');
  });

  test('says the list could not be read, with no count and no rows', async () => {
    await openUnread(false);

    expect(wrapper.text()).toContain('読み込みに失敗しました');
    expect(wrapper.get('.toolbar').text()).not.toContain('人');
    expect(wrapper.find('table').exists()).toBe(false);
  });

  test('＋ メンバーを追加 is refused, and opens the form once the list is read', async () => {
    await openUnread(false);

    expect(button('.toolbar', '＋ メンバーを追加').element.disabled).toBe(true);

    await pressPastDisabled(button('.toolbar', '＋ メンバーを追加'));

    expect(wrapper.find('.inspector').exists()).toBe(false);

    readFails = false;
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();
    await button('.toolbar', '＋ メンバーを追加').trigger('click');

    expect(wrapper.get('.inspector h3').text()).toBe(MEMBER_TEXT.addHeading);
  });

  test.each([
    ['保存', () => expect(requests.slice(-2)).toEqual(['PUT /members', 'GET /members'])],
    ['元に戻す', () => expect(wrapper.get('.toolbar').text()).not.toContain('未保存')],
  ])(
    'the toolbar’s %s is refused over an unsaved order, and does what it does once the list is read',
    async (label, expectItRan) => {
      await openUnread(true);

      expect(button('.toolbar', label).element.disabled).toBe(true);

      await pressPastDisabled(button('.toolbar', label));

      expect(requests).toEqual(['GET /members']);
      expect(draft.order).not.toBeNull();

      readFails = false;
      await button('.toolbar', '再読み込み').trigger('click');
      await flushPromises();

      expect(wrapper.get('.toolbar').text()).toContain('3 人');

      await button('.toolbar', label).trigger('click');
      await flushPromises();

      expectItRan();
    },
  );
});

describe('MembersPage.vue’s list 保存, once the screen is left and opened again before it is answered', () => {
  let router: Router;

  beforeEach(async () => {
    wrapper.unmount();
    wrapper = await mountPage(MembersPage, {
      routes: [{ path: '/elsewhere', component: { render: () => null } }],
      setUp: (r) => (router = r),
    });
    await flushPromises();
  });

  test('is not sent twice, and the screen reads the list once it is answered', async () => {
    await addToTheList();
    held = 'PUT /members';
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();
    await router.push('/elsewhere');
    await router.push('/');
    await flushPromises();

    expect(button('.toolbar', '保存').element.disabled).toBe(true);

    await pressPastDisabled(button('.toolbar', '保存'));

    expect(requests.filter((r) => r === 'PUT /members')).toHaveLength(1);

    serverMembers = [FIRST, SECOND, THIRD, member(ADDED.channelId, ADDED.name, 3)];
    await answerHeld();

    expect(requests.at(-1)).toBe('GET /members');
    expect(wrapper.get('.toolbar').text()).not.toContain('未保存');
    expect(row(ADDED.name).text()).not.toContain('未保存');
  });

  // A read sent before the save is answered could be newer than what was sent, and would then be put
  // back to it; reading only after the answer leaves nothing older to show over something newer.
  test('the screen opened again reads the list only once the save is answered, and shows what it saved', async () => {
    await addToTheList();
    held = 'PUT /members';
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();
    await router.push('/elsewhere');
    held = '';

    const readsBefore = requests.filter((r) => r === 'GET /members').length;

    await router.push('/');
    await flushPromises();

    expect(requests.filter((r) => r === 'GET /members')).toHaveLength(readsBefore);
    expect(wrapper.find('table').exists()).toBe(false);

    readFails = true;
    release();
    await flushPromises();

    expect(requests.at(-1)).toBe('GET /members');
    expect(order()).toEqual([FIRST.name, SECOND.name, THIRD.name, ADDED.name]);
    expect(row(ADDED.name).text()).not.toContain('未保存');
    expect(wrapper.get('.toolbar').text()).toContain('4 人');
  });

  // Reading would fail meanwhile, so a read sent at once would say so; the screen waits as if the list were being read.
  test('the screen opened again looks as if the list were being read until the save is answered', async () => {
    await addToTheList();
    held = 'PUT /members';
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();
    await router.push('/elsewhere');
    held = '';
    readFails = true;
    await router.push('/');
    await flushPromises();

    expect(wrapper.text()).not.toContain('読み込みに失敗しました');
    expect(wrapper.get('.toolbar').text()).not.toContain('人');
    expect(wrapper.find('table').exists()).toBe(false);
    expect(button('.toolbar', '＋ メンバーを追加').element.disabled).toBe(true);

    readFails = false;
    serverMembers = [FIRST, SECOND, THIRD, member(ADDED.channelId, ADDED.name, 3)];
    release();
    await flushPromises();

    expect(wrapper.get('.toolbar').text()).toContain('4 人');
  });

  // The list's 保存 holds every screen until it is answered, so nothing is added meanwhile; what the
  // screens already left would do is read the list once more each.
  test('once answered, only the screen open now reads the list, not the ones left before it', async () => {
    await moveARow();
    held = 'PUT /members';
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();
    await router.push('/elsewhere');
    held = '';
    await router.push('/');
    await flushPromises();
    await router.push('/elsewhere');
    await router.push('/');
    await flushPromises();

    const before = requests.length;

    release();
    await flushPromises();

    expect(requests.slice(before)).toEqual(['GET /members']);
    expect(wrapper.get('.toolbar').text()).not.toContain('未保存');
  });
});

/**
 * Each way a request answered after its screen was left would reach the shared draft (#323):
 * through `replaceSaved`, by what a save or a 削除 sent, by a 404 taking the member out, or by
 * the read of the list that follows any of them. The screen opened again has added a member
 * meanwhile, and the server now has that member too, so a left screen that reconciled the draft
 * with its own late read would take the unsaved row away.
 */
const LEFT = [
  {
    name: 'a read of the list',
    request: 'GET /members',
    press: () => button('.toolbar', '再読み込み').trigger('click'),
  },
  {
    name: 'a row’s 保存',
    request: `PUT /members/${FIRST.channelId}`,
    press: async () => {
      await wrapper.get('#f-name').setValue(TYPED);
      await wrapper.get('.inspector-foot button.primary').trigger('click');
    },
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
    name: 'a row’s 保存 refused with a 404',
    request: `PUT /members/${FIRST.channelId}`,
    gone: true,
    press: async () => {
      await wrapper.get('#f-name').setValue(TYPED);
      await wrapper.get('.inspector-foot button.primary').trigger('click');
    },
  },
  {
    name: 'a 削除 refused with a 404',
    request: `DELETE /members/${FIRST.channelId}`,
    gone: true,
    press: async () => {
      await button('.inspector-foot', '削除').trigger('click');
      await button('.inspector-foot', '削除を確定').trigger('click');
    },
  },
];

describe.each(LEFT)('MembersPage.vue when $name is answered after the screen was left', (left) => {
  let router: Router;

  beforeEach(async () => {
    wrapper.unmount();
    wrapper = await mountPage(MembersPage, {
      routes: [{ path: '/elsewhere', component: { render: () => null } }],
      setUp: (r) => (router = r),
    });
    await flushPromises();
  });

  test('the draft the screen opened again holds is left as it is, and the left screen reads nothing', async () => {
    if (left.gone) answers[left.request] = { status: 404, body: { error: 'このメンバーが見つかりません' } };

    held = left.request;
    await left.press();
    await flushPromises();

    expect(requests.at(-1)).toBe(left.request);

    await router.push('/elsewhere');

    // The screen opened again reads the list at once, and adds a member to it.
    held = '';
    await router.push('/');
    await flushPromises();
    await addToTheList();

    const draftBefore = JSON.stringify(draft);
    const before = requests.length;

    // Somebody else has saved that member by the time the left screen's request is answered.
    serverMembers = [FIRST, SECOND, THIRD, member(ADDED.channelId, ADDED.name, 3)];
    release();
    await flushPromises();

    expect(requests.slice(before)).toEqual([]);
    expect(JSON.stringify(draft)).toBe(draftBefore);
    expect(row(ADDED.name).text()).toContain('未保存');
  });
});

/**
 * Why a write failed, said over the edit panel (保存できません), stays over a read of the list
 * (#335): no read the screen sends comes back after the failure, and one the user sends after it
 * reads the same member. Each write is refused in a way that puts the message in the edit panel;
 * a 404 and a 409 say why in a toast instead.
 */
const REFUSED = [
  {
    name: 'a row’s 保存 refused with a 400 about a field',
    request: `PUT /members/${FIRST.channelId}`,
    answer: { status: 400, body: { error: '名前を入れてください', detail: 'name must not be empty' } },
    message: '名前を入れてください',
    field: '#f-name',
    prepare: async () => {},
    press: () => button('.inspector-foot', '保存'),
  },
  {
    name: 'a row’s 保存 refused with a 500',
    request: `PUT /members/${FIRST.channelId}`,
    answer: { status: 500, body: { error: '保存できませんでした' } },
    message: '保存できませんでした',
    field: null,
    prepare: async () => {},
    press: () => button('.inspector-foot', '保存'),
  },
  {
    name: 'a 削除 refused with a 500',
    request: `DELETE /members/${FIRST.channelId}`,
    answer: { status: 500, body: { error: '削除できませんでした' } },
    message: '削除できませんでした',
    field: null,
    prepare: () => button('.inspector-foot', '削除').trigger('click'),
    press: () => button('.inspector-foot', '削除を確定'),
  },
  {
    name: 'the list’s 保存 refused about an added member',
    request: 'PUT /members',
    answer: {
      status: 400,
      body: { error: '名前を入れてください', detail: 'name must not be empty', channelId: ADDED.channelId },
    },
    message: '名前を入れてください',
    field: '#f-name',
    prepare: addToTheList,
    press: () => button('.toolbar', '保存'),
  },
];

describe.each(REFUSED)('MembersPage.vue’s 保存できません once $name', (refused) => {
  beforeEach(() => {
    answers[refused.request] = refused.answer;
  });

  function expectBanner(): void {
    expect(wrapper.get('.inspector-body').text()).toContain(refused.message);
    if (refused.field !== null) expect(wrapper.get(refused.field).attributes('aria-invalid')).toBe('true');
  }

  test('no read of the list follows the refusal, and the message stays', async () => {
    await refused.prepare();
    await refused.press().trigger('click');
    await flushPromises();

    expect(requests.at(-1)).toBe(refused.request);
    expectBanner();
  });

  test('the write is not sent while the list is read: no read is under way when it fails', async () => {
    await refused.prepare();
    held = 'GET /members';
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(refused.press().element.disabled).toBe(true);

    await pressPastDisabled(refused.press());

    expect(requests).not.toContain(refused.request);

    await answerHeld();
  });

  test('再読み込み pressed after the refusal keeps the message', async () => {
    await refused.prepare();
    await refused.press().trigger('click');
    await flushPromises();
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(fakeConfirm).not.toHaveBeenCalled();
    expect(requests.at(-1)).toBe('GET /members');
    expectBanner();
  });
});

describe('MembersPage.vue’s 削除 after a row’s 保存 was refused about a field', () => {
  test('takes the field’s mark away as it starts, and does not tie its own failure to the field', async () => {
    answers[`PUT /members/${FIRST.channelId}`] = REFUSED[0]!.answer;
    answers[`DELETE /members/${FIRST.channelId}`] = REFUSED[2]!.answer;
    await button('.inspector-foot', '保存').trigger('click');
    await flushPromises();

    expect(wrapper.get('#f-name').attributes('aria-invalid')).toBe('true');

    held = `DELETE /members/${FIRST.channelId}`;
    await button('.inspector-foot', '削除').trigger('click');
    await button('.inspector-foot', '削除を確定').trigger('click');
    await flushPromises();

    expect(wrapper.get('#f-name').attributes('aria-invalid')).toBe('false');

    await answerHeld();

    expect(wrapper.get('.inspector-body').text()).toContain(REFUSED[2]!.message);
    expect(wrapper.get('#f-name').attributes('aria-invalid')).toBe('false');
    expect(wrapper.get('#f-name').attributes('aria-describedby')).toBeUndefined();
  });
});

/** What clears 保存できません, after a row’s 保存 refused with a 500: an action of the user’s, never a read. */
describe('MembersPage.vue’s 保存できません once a row’s 保存 was refused, against what clears it', () => {
  const refused = REFUSED[1]!;

  beforeEach(() => {
    answers[refused.request] = refused.answer;
  });

  async function refuse(): Promise<void> {
    await button('.inspector-foot', '保存').trigger('click');
    await flushPromises();

    expect(wrapper.get('.inspector-body').text()).toContain(refused.message);
  }

  function bannerShown(): boolean {
    return wrapper.get('.inspector-body').text().includes(refused.message);
  }

  test('another row clears it', async () => {
    await refuse();
    await row(SECOND.name).trigger('click');

    expect(bannerShown()).toBe(false);
  });

  test('＋ メンバーを追加 clears it', async () => {
    await refuse();
    await button('.toolbar', '＋ メンバーを追加').trigger('click');

    expect(bannerShown()).toBe(false);
  });

  test('元に戻す clears it', async () => {
    await moveARow();
    await refuse();
    await button('.toolbar', '元に戻す').trigger('click');

    expect(bannerShown()).toBe(false);
  });

  test('再読み込み clears it with what is typed, once the user says it may go', async () => {
    await wrapper.get('#f-name').setValue(TYPED);
    await refuse();
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();

    expect(fakeConfirm).toHaveBeenCalledOnce();
    expect(bannerShown()).toBe(false);
  });

  test('← 一覧 and the same row opened again keep it', async () => {
    await refuse();
    await button('.inspector-foot', '← 一覧').trigger('click');
    await button('.toolbar', '再読み込み').trigger('click');
    await flushPromises();
    await row(FIRST.name).trigger('click');

    expect(bannerShown()).toBe(true);
  });
});

describe('MembersPage.vue’s 保存できません once the list’s 保存 was refused about an added member', () => {
  test('a saved row clears it', async () => {
    answers['PUT /members'] = REFUSED[3]!.answer;
    await addToTheList();
    await button('.toolbar', '保存').trigger('click');
    await flushPromises();

    expect(wrapper.get('.inspector-body').text()).toContain(REFUSED[3]!.message);

    await row(FIRST.name).trigger('click');

    expect(wrapper.get('.inspector-body').text()).not.toContain(REFUSED[3]!.message);
    expect(wrapper.get('#f-name').attributes('aria-invalid')).toBe('false');
  });
});
