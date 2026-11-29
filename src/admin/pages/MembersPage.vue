<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import MemberAvatar from '@/parts/MemberAvatar.vue';

import DateField from '../components/DateField.vue';
import HelpLink from '../components/HelpLink.vue';
import SplitHandle from '../components/SplitHandle.vue';
import { AdminApiError, deleteJson, errorDetail, getJson, putJson } from '../lib/api';
import {
  LOOKUP_TEXT,
  blocksAdding,
  createRequestGate,
  isChannelIdShape,
  lookupFailure,
  lookupFound,
  lookupView,
  type ChannelLookup,
  type ChannelLookupBody,
} from '../lib/channel-lookup';
import { useCrumbDetail } from '../lib/crumb';
import {
  COLOR_KEYS,
  MEMBER_TEXT,
  blankNewMember,
  editWouldBeLost,
  fieldForSaveError,
  fieldsOnReload,
  isHexColor,
  memberOfListSaveError,
  moveId,
  normalizeColor,
  pickerValue,
  reconcileOrder,
  sameOrder,
  savedAfterListSave,
  savedAfterRemove,
  savedAfterRowSave,
  toFormFields,
  type ColorKey,
  type Member,
  type MemberFieldKey,
  type MemberFormFields,
  type NewMemberFields,
} from '../lib/members';
import { clearDraft, draft, listSave, startListSave, warnWhileDraft } from '../lib/members-draft';
import { forgetPublicData, previewOpen } from '../lib/preview';
import { showToast } from '../lib/toast';
import { EDITING_TEXT } from '../lib/editing';
import { confirmDiscard, useUnsavedGuard } from '../lib/unsaved-guard';

/**
 * メンバー (#144's data screens task, #211) - #158's `GET`/`PUT
 * /admin/api/members/:id`, and #211's add, order and delete.
 *
 * Adding a member and moving one are edits to the list, kept in `draft` until
 * the toolbar's 保存 sends them together (`PUT /admin/api/members`): the
 * public site never reads a half-moved list. Editing one member's own fields
 * and deleting one still save at once, as before.
 */

const saved = ref<Member[]>([]);
const loading = ref(false);
const loadError = ref<string | null>(null);

/**
 * Whether the screen knows the list (#323): it has been read since the screen
 * opened, or a list 保存 from before told what it saved (`replaceSaved` sets
 * it). Until then there is no list to count, add to or save - a read that
 * failed is not a list with nobody in it - so the count and the rows are not
 * shown, and 「＋ メンバーを追加」 and the toolbar's 保存 and 元に戻す are stopped.
 */
const listRead = ref(false);
const selectedId = ref<string | null>(null);
const detail = ref(false);

/** The blank form 「＋ メンバーを追加」 opens; it joins the list only through 一覧に追加. */
const newForm = ref<NewMemberFields | null>(null);
const fields = ref<MemberFormFields | null>(null);
const saving = ref(false);

/** The list's 保存, from this screen or from the one before it was left and opened again (`listSave`). */
const listSaving = computed(() => listSave.value !== null);

/**
 * A row's 保存 or 削除, or the list's 保存, is under way. Nothing starts another
 * request or changes what the panel shows until it is answered, so the answer
 * (an error, the panel closing, a read of the list) lands on the member it was
 * asked for; the buttons that would are disabled and their handlers return.
 */
const busy = computed(() => listSaving.value || saving.value);

/**
 * `busy`, or the list being read: a read replaces the rows, so choosing a row,
 * opening 「新しいメンバー」 and the toolbar's 保存 and 元に戻す wait for it too.
 * Moving a row does not: a read keeps the moved order (`reconcileOrder`).
 */
const locked = computed(() => loading.value || busy.value);
const confirmingRemove = ref(false);
const errorMessage = ref<string | null>(null);
const errorField = ref<MemberFieldKey | null>(null);
const listError = ref<string | null>(null);

/**
 * A list save's 400 about an added member, kept over the list instead of
 * shown in the edit panel: set only when showing that member would throw away
 * what is typed there (`editWouldBeLost`). 該当の行を表示 shows it then.
 */
const rowError = ref<{ channelId: string; message: string; detail: string } | null>(null);
const shownRowError = computed(() => {
  const error = rowError.value;
  const member = error === null ? undefined : draft.added.find((a) => a.channelId === error.channelId);

  return error === null || member === undefined ? null : { ...error, name: member.name };
});

/** The id the edit panel's 保存できません banner has, for the fields it names to point at. */
const SAVE_ERROR_ID = 'members-save-error';

/** `aria-describedby` for `key`'s field: the banner, while the banner is about that field. */
function describedBy(key: MemberFieldKey): string | undefined {
  return errorField.value === key ? SAVE_ERROR_ID : undefined;
}

/**
 * What YouTube said about the channel_id typed in the new member's form (#276).
 * It is only drawn for the id it was asked for (`lookupView`), and a request
 * that is no longer the latest never writes here (`lookupGate`).
 */
const lookup = ref<ChannelLookup | null>(null);
const lookupGate = createRequestGate();
const lookupShown = computed(() => lookupView(newForm.value?.channelId ?? '', lookup.value));
const addBlocked = computed(() => blocksAdding(lookupShown.value));
/** The answer to draw while the view is `found`; `lookupView` has already checked it is for the id typed now. */
const foundLookup = computed(() =>
  lookupShown.value === 'found' && lookup.value?.status === 'found' ? lookup.value : null,
);

/** The id of the box that asks, for the 一覧に追加 button to point at while it is refused. */
const LOOKUP_ID = 'members-channel-lookup';

async function checkChannel(channelId: string): Promise<void> {
  const ticket = lookupGate.start();

  lookup.value = { status: 'loading', channelId };

  try {
    const body = await getJson<ChannelLookupBody>(`/channel-lookup/${encodeURIComponent(channelId)}`);

    if (lookupGate.isCurrent(ticket)) lookup.value = lookupFound(body);
  } catch (error) {
    if (lookupGate.isCurrent(ticket)) lookup.value = lookupFailure(error, channelId);
  }
}

// Asked once the id is 24 characters, not on every key: each question is a
// YouTube API call. Any other value - shorter, longer, or the form gone -
// drops the answer in flight as well as the one shown.
watch(
  () => newForm.value?.channelId.trim() ?? '',
  (channelId) => {
    if (isChannelIdShape(channelId)) {
      void checkChannel(channelId);
    } else {
      lookupGate.cancel();
      lookup.value = null;
    }
  },
);

const savedIds = computed(() => saved.value.map((m) => m.channelId));
const orderedIds = computed(() => draft.order ?? savedIds.value);
const dirty = computed(() => draft.added.length > 0 || !sameOrder(orderedIds.value, savedIds.value));

interface Row {
  channelId: string;
  name: string;
  colorKey: string;
  activityStartDate: string;
  activityEndDate: string | null;
  isNew: boolean;
}

const rows = computed<Row[]>(() => {
  const byId = new Map<string, Row>();

  for (const m of saved.value) byId.set(m.channelId, { ...m, isNew: false });
  for (const a of draft.added) byId.set(a.channelId, { ...a, isNew: true });

  return orderedIds.value.flatMap((id) => byId.get(id) ?? []);
});

const selected = computed(() => saved.value.find((m) => m.channelId === selectedId.value) ?? null);
const selectedAdded = computed(() => draft.added.find((a) => a.channelId === selectedId.value) ?? null);
const activeFields = computed<MemberFormFields | null>(() => newForm.value ?? selectedAdded.value ?? fields.value);
const activeName = computed(() =>
  newForm.value === null ? (selected.value?.name ?? selectedAdded.value?.name ?? '') : '',
);
const activeEnded = computed(() => (selected.value ?? selectedAdded.value)?.activityEndDate);

/**
 * What is typed in the edit panel and not yet kept (#286): a 「新しいメンバー」
 * form that is not blank, or a saved member's fields that differ from the saved
 * ones. An added member's own fields are not it: they are the draft's, and
 * `dirty` covers the draft.
 */
const editDirty = computed(() => editWouldBeLost(newForm.value, fields.value, selected.value));

/** What 変更を捨てる does: the panel shows what it showed before anything was typed. */
function discardEdit(): void {
  if (newForm.value !== null) {
    newForm.value = blankNewMember();
  } else if (selected.value !== null) {
    fields.value = toFormFields(selected.value);
  }

  errorMessage.value = null;
  errorField.value = null;
}

useUnsavedGuard(() => editDirty.value, discardEdit);

// The one place a response writes `fields`: every read of the list (a save, the
// list's 保存, 再読み込み, a delete), and what a save or a delete sent ahead of
// that read, replaces `saved` (`replaceSaved`), and so `selected`. What is
// typed stays over the new values (`fieldsOnReload`); the only other writers
// are the user's own typing and `discardEdit`, which they confirmed.
watch(selected, (member, previous) => {
  fields.value = fieldsOnReload(fields.value, previous, member);
  errorMessage.value = null;
  errorField.value = null;
  confirmingRemove.value = false;
});

/** Only the latest `load` writes: a slower, older one must not put its list over a newer one's (and so reset the fields a list save put back). */
const loadGate = createRequestGate();

/**
 * The screen has been left (#323). A request it sent can still be answered
 * after that, and `draft` is shared with the screen opened next: a screen
 * already left neither reconciles the draft with what it read or sent nor
 * reads the list again. The screen open now does both for itself.
 */
let left = false;

/**
 * The one place the saved list is replaced: by a read of it, and - just before
 * that read - by what a save or a 削除 the server took has made of it (#323),
 * so that a read that fails still leaves the list and the edit panel at what
 * was saved. A read that succeeds replaces it again, and what it says is the
 * one shown. Either way the draft is reconciled with it here.
 */
function replaceSaved(members: Member[]): void {
  if (left) return;

  saved.value = members;
  listRead.value = true;

  // Unsaved changes survive a reload: the order is reconciled with whoever
  // joined or left meanwhile rather than replaced by the saved one. A member
  // somebody else has since added under the same id is the saved one now, so
  // the unsaved copy goes - it would only be refused again.
  const taken = new Set(savedIds.value);

  draft.added = draft.added.filter((a) => !taken.has(a.channelId));

  if (rowError.value !== null && !draft.added.some((a) => a.channelId === rowError.value?.channelId)) {
    rowError.value = null;
  }

  if (draft.order !== null) {
    draft.order = reconcileOrder(draft.order, [...savedIds.value, ...draft.added.map((a) => a.channelId)]);
  }

  // Not while 「新しいメンバー」 is open: that form is what the panel shows, and no row is chosen.
  if (selectedId.value === null && newForm.value === null && rows.value.length > 0) {
    selectedId.value = rows.value[0]!.channelId;
  }
}

async function load(): Promise<void> {
  if (left) return;

  const ticket = loadGate.start();

  loading.value = true;
  loadError.value = null;

  try {
    const body = await getJson<{ members: Member[] }>('/members');

    if (!loadGate.isCurrent(ticket)) return;

    replaceSaved(body.members);
  } catch (error) {
    if (loadGate.isCurrent(ticket)) loadError.value = error instanceof AdminApiError ? error.message : String(error);
  } finally {
    if (loadGate.isCurrent(ticket)) loading.value = false;
  }
}

/** Reads the list again for 再読み込み. Returns while `locked`, as the button is disabled then. */
function reload(): void {
  if (locked.value) return;

  if (confirmDiscard()) void load();
}

function selectRow(channelId: string): void {
  if (locked.value) return;

  // A click on the row the banner is about shows the error there, as the
  // banner's own button does: the banner has said all it had to. Only a click
  // does this - the selection also moves when a row is deleted.
  if (rowError.value?.channelId === channelId) {
    openErrorRow();
    return;
  }

  // Another row replaces what the edit panel shows; unsaved typing goes only if the user says so (#286).
  // The open 「新しいメンバー」 form goes too, even for the row that looks selected: 元に戻す
  // and a reload select the first row while the form is still open.
  if ((channelId !== selectedId.value || newForm.value !== null) && !confirmDiscard()) return;

  // What a failed save said is about the member it was shown for.
  if (channelId !== selectedId.value) {
    errorMessage.value = null;
    errorField.value = null;
  }

  newForm.value = null;
  selectedId.value = channelId;
  detail.value = true;
}

/** Returns while `locked`, as the edit panel's own buttons all do: the panel is inert then, and disabled is the second stop. */
function back(): void {
  if (locked.value) return;

  if (confirmDiscard()) detail.value = false;
}

function addMember(): void {
  if (locked.value || !listRead.value) return;

  // A form already open is replaced by a blank one, and a member's typed changes go with it.
  if (!confirmDiscard()) return;

  newForm.value = blankNewMember();
  selectedId.value = null;
  errorMessage.value = null;
  errorField.value = null;
  detail.value = true;
}

/** Puts the blank form's member at the end of the list. Nothing is written until 保存. */
function addToList(): void {
  const member = newForm.value;

  if (locked.value || member === null || addBlocked.value) return;

  member.channelId = member.channelId.trim();

  // Refused here rather than at 保存: a repeated id would show twice in the
  // list, and the server's 409 for it would read as "somebody else changed
  // the list" and come back on every later save.
  if (member.channelId === '') {
    showToast(MEMBER_TEXT.channelIdEmpty);
    return;
  }

  if (orderedIds.value.includes(member.channelId)) {
    showToast(MEMBER_TEXT.channelIdTaken);
    return;
  }

  normalizeColors(member);
  draft.order = [...orderedIds.value, member.channelId];
  draft.added.push(member);
  newForm.value = null;
  selectedId.value = member.channelId;
}

function removeAdded(): void {
  const id = selectedId.value;

  if (locked.value || id === null) return;

  draft.added = draft.added.filter((a) => a.channelId !== id);
  draft.order = orderedIds.value.filter((other) => other !== id);
  selectedId.value = rows.value[0]?.channelId ?? null;
  if (rowError.value?.channelId === id) rowError.value = null;
  errorMessage.value = null;
  errorField.value = null;
  detail.value = false;
}

/** Returns while `busy`: the list stays in the order it had when the request was sent until it is answered. */
function move(channelId: string, delta: -1 | 1): void {
  if (busy.value) return;

  draft.order = moveId(orderedIds.value, channelId, delta);
}

/** Returns before the list is read too: the rows it would put back are not shown then. */
function discard(): void {
  if (locked.value || !listRead.value) return;

  clearDraft();
  listError.value = null;
  rowError.value = null;
  errorMessage.value = null;
  errorField.value = null;

  if (newForm.value === null && selectedAdded.value === null && selected.value === null) {
    selectedId.value = rows.value[0]?.channelId ?? null;
  }
}

/**
 * Puts a list save's 400 where a one-member save's goes: the member it is
 * about is selected and the edit panel says why. The worker names the member;
 * which field is read from the worker's detail, as `save` does, so this screen does
 * not hold a second copy of the worker's checks.
 */
async function showAddedMemberError(channelId: string, message: string, refusedDetail: string): Promise<void> {
  newForm.value = null;
  selectedId.value = channelId;
  detail.value = true;

  // Changing the selection clears the edit panel's error (`watch(selected)`
  // above), and that runs after this line: set the error once it has.
  await nextTick();

  errorMessage.value = message;
  errorField.value = fieldForSaveError(refusedDetail);
}

/**
 * The button over the list, and a click on that row: the user chose to move,
 * so what is typed in the edit panel goes - once they have said it may (#286).
 * Only the move the save's 400 would have made itself is automatic and asks
 * nothing; that one stays over the list instead (`rowError`).
 */
function openErrorRow(): void {
  const error = rowError.value;

  if (error === null || locked.value || !confirmDiscard()) return;

  rowError.value = null;

  // The banner, and the button in it that may have had focus, is gone; the
  // field the error is about is where the user goes next.
  void showAddedMemberError(error.channelId, error.message, error.detail).then(async () => {
    await nextTick();
    document.querySelector<HTMLElement>('.inspector [aria-invalid="true"]')?.focus();
  });
}

async function saveList(): Promise<void> {
  if (locked.value || !listRead.value) return;

  const finish = startListSave();
  let accepted: Member[] | null = null;

  listError.value = null;
  rowError.value = null;
  errorMessage.value = null;
  errorField.value = null;

  for (const member of draft.added) normalizeColors(member);

  const sent = savedAfterListSave(saved.value, draft.added, orderedIds.value);

  try {
    await putJson('/members', { add: draft.added, order: orderedIds.value });
    accepted = sent;
    forgetPublicData();
    clearDraft();
    replaceSaved(sent);
    await load();

    // Saved either way; a read that failed leaves the list as it was sent.
    showToast(loadError.value === null ? '保存しました' : MEMBER_TEXT.savedReadFailed);
  } catch (error) {
    const channelId =
      error instanceof AdminApiError && error.status === 400
        ? memberOfListSaveError(
            error.body,
            draft.added.map((a) => a.channelId),
          )
        : null;

    if (error instanceof AdminApiError && channelId !== null) {
      // Moving to the member would replace what is typed in the edit panel;
      // say so over the list and leave the panel as it is.
      if (editWouldBeLost(newForm.value, fields.value, selected.value)) {
        rowError.value = { channelId, message: error.message, detail: errorDetail(error) };
      } else {
        await showAddedMemberError(channelId, error.message, errorDetail(error));
      }
    } else if (error instanceof AdminApiError && error.status === 409) {
      showToast(MEMBER_TEXT.listChanged);
    } else {
      listError.value = error instanceof AdminApiError ? error.message : String(error);
    }
  } finally {
    finish(accepted);
  }
}

/**
 * A row's 保存 or 削除 answered 404 (#323): another screen deleted the member.
 * It is taken out of the list, as a 削除 here would, and the list is read again.
 */
async function forgetGoneMember(channelId: string, toast: string): Promise<void> {
  showToast(toast);
  selectedId.value = null;
  detail.value = false;
  replaceSaved(savedAfterRemove(saved.value, channelId));
  await load();
}

async function save(): Promise<void> {
  if (locked.value || selectedId.value === null || fields.value === null) return;

  const channelId = selectedId.value;

  saving.value = true;
  errorMessage.value = null;
  errorField.value = null;

  normalizeColors(fields.value);

  const sent = { ...fields.value };

  try {
    await putJson(`/members/${encodeURIComponent(channelId)}`, sent);
    forgetPublicData();
    replaceSaved(savedAfterRowSave(saved.value, channelId, sent));
    await load();
    showToast(loadError.value === null ? '保存しました' : MEMBER_TEXT.savedReadFailed);
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) {
      await forgetGoneMember(channelId, MEMBER_TEXT.goneOnSave);
    } else if (error instanceof AdminApiError) {
      errorMessage.value = error.message;
      errorField.value = fieldForSaveError(errorDetail(error));
    } else {
      errorMessage.value = String(error);
    }
  } finally {
    saving.value = false;
  }
}

async function removeSaved(): Promise<void> {
  if (locked.value || selectedId.value === null) return;

  const channelId = selectedId.value;

  saving.value = true;
  errorMessage.value = null;

  try {
    await deleteJson(`/members/${encodeURIComponent(channelId)}`);
    forgetPublicData();
    selectedId.value = null;
    detail.value = false;
    replaceSaved(savedAfterRemove(saved.value, channelId));
    await load();
    showToast(loadError.value === null ? MEMBER_TEXT.removed : MEMBER_TEXT.removedReadFailed);
  } catch (error) {
    confirmingRemove.value = false;

    if (error instanceof AdminApiError && error.status === 404) {
      await forgetGoneMember(channelId, MEMBER_TEXT.goneOnRemove);
    } else if (error instanceof AdminApiError && error.status === 409) {
      showToast(MEMBER_TEXT.hasRecords);
    } else {
      errorMessage.value = error instanceof AdminApiError ? error.message : String(error);
    }
  } finally {
    saving.value = false;
  }
}

/** 削除: asks to confirm. Returns while `locked`, as the rest of the edit panel's buttons do. */
function askToRemove(): void {
  if (locked.value) return;

  confirmingRemove.value = true;
}

/** キャンセル: takes 削除's question back. Returns while `locked`, as `askToRemove` does. */
function cancelRemove(): void {
  if (locked.value) return;

  confirmingRemove.value = false;
}

/** A nullable text column: an empty box is null, not the empty string the server would refuse. */
/**
 * Beside 活動終了 while it is empty, which a date field cannot say inside
 * itself as the text field's placeholder did (#319).
 */
const END_NOTE_ID = 'f-end-note';

function setEndDate(value: string): void {
  if (activeFields.value === null) return;

  activeFields.value.activityEndDate = value || null;
}

/** 活動終了's own description: the save's error when it is about this field, and 活動中 while it is empty. */
function endDescribedBy(): string | undefined {
  const ids = [describedBy('activityEndDate'), activeFields.value?.activityEndDate == null ? END_NOTE_ID : undefined];

  return ids.filter((id) => id !== undefined).join(' ') || undefined;
}

function setNullable(key: 'globalname' | 'twitter' | 'twitch', event: Event): void {
  if (activeFields.value === null) return;

  activeFields.value[key] = (event.target as HTMLInputElement).value || null;
}

/** A colour written without its `#` ("1a2b3c") is given one; anything else is left for the server to judge. */
function normalizeColors(target: MemberFormFields): void {
  for (const key of COLOR_KEYS) target[key] = normalizeColor(target[key]);
}

const COLOR_BOXES: readonly { key: ColorKey; id: string; label: string }[] = [
  { key: 'colorKey', id: 'f-color-key', label: 'key' },
  { key: 'colorSub', id: 'f-color-sub', label: 'sub' },
  { key: 'colorLight', id: 'f-color-light', label: 'light' },
  { key: 'colorBack', id: 'f-color-back', label: 'back' },
];

function colorText(key: ColorKey): string {
  return activeFields.value?.[key] ?? '';
}

function fixColor(key: ColorKey): void {
  if (activeFields.value === null) return;

  activeFields.value[key] = normalizeColor(activeFields.value[key]);
}

function pickColor(key: ColorKey, event: Event): void {
  if (activeFields.value === null) return;

  activeFields.value[key] = (event.target as HTMLInputElement).value;
}

// Closing or reloading the tab loses `draft` (lib/members-draft.ts's
// `warnWhileDraft`). While this screen is open, its own `dirty` says whether it does.
let stopWarning = (): void => {};

onMounted(() => {
  stopWarning = warnWhileDraft(() => dirty.value);

  const pending = listSave.value;

  if (pending === null) {
    void load();
    return;
  }

  // The list's 保存 from before this screen was left is still under way (#323).
  // The list is read only once it is answered: a read sent now could be newer
  // than what the save sent, and would then be put back to it. Meanwhile the
  // screen looks as it does while the list is read - no count, no rows.
  void pending.then((sent) => {
    if (sent !== null) replaceSaved(sent);

    return load();
  });
});

onBeforeUnmount(() => {
  left = true;
  stopWarning();
});

useCrumbDetail(() => (newForm.value ? MEMBER_TEXT.addHeading : activeFields.value ? activeName.value : null));

import PreviewButton from '../components/PreviewButton.vue';
import PreviewPane from '../components/PreviewPane.vue';

const MemberPreview = defineAsyncComponent(() => import('../components/previews/MemberPreview.vue'));
</script>

<template>
  <div class="main" :class="{ detail }">
    <div class="pane">
      <div class="toolbar">
        <h2>メンバー</h2>
        <HelpLink section="members" />
        <span v-if="dirty" class="chip waiting">{{ EDITING_TEXT.unsaved }}</span>
        <span class="grow"></span>
        <!-- Not before the list is read: a read that failed, or one not answered yet, is not a list of nobody. -->
        <span v-if="listRead" class="sub num">{{ rows.length }} 人</span>
        <!-- Always there, unsaved changes or not: a 409 from 保存 says to reload, and the draft is kept across it. -->
        <button class="btn quiet" type="button" :disabled="locked" @click="reload">再読み込み</button>
        <template v-if="dirty">
          <button class="btn quiet" type="button" :disabled="locked || !listRead" @click="discard">
            {{ MEMBER_TEXT.discard }}
          </button>
          <button class="btn primary" type="button" :disabled="locked || !listRead" @click="saveList">保存</button>
        </template>
        <button class="btn" type="button" :disabled="locked || !listRead" @click="addMember">＋ メンバーを追加</button>
      </div>
      <div class="scroller">
        <div v-if="loadError" class="empty-note">
          <b>読み込みに失敗しました</b>
          <div class="sub">{{ loadError }}</div>
        </div>
        <div v-if="listError" class="panel flag">
          <h4>保存できません</h4>
          <div class="hint">{{ listError }}</div>
        </div>
        <div v-if="shownRowError" class="panel flag" role="alert">
          <h4>保存できません</h4>
          <div class="hint">{{ MEMBER_TEXT.rowErrorLead(shownRowError.name, shownRowError.channelId) }}</div>
          <div class="hint">{{ shownRowError.message }}</div>
          <div class="stack">
            <button class="btn" type="button" :disabled="locked" @click="openErrorRow">
              {{ MEMBER_TEXT.openErrorRow }}
            </button>
          </div>
        </div>
        <table v-if="listRead" class="grid">
          <thead>
            <tr>
              <th>順</th>
              <th></th>
              <th>色</th>
              <th>名前</th>
              <th>活動開始</th>
              <th>活動終了</th>
              <th>channel_id</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(m, index) in rows"
              :key="m.channelId"
              :aria-selected="m.channelId === selectedId"
              tabindex="0"
              @click="selectRow(m.channelId)"
              @keydown.enter="selectRow(m.channelId)"
              @keydown.space.prevent="selectRow(m.channelId)"
            >
              <td class="num">{{ index }}</td>
              <td class="move" @click.stop @keydown.stop>
                <button
                  class="btn quiet"
                  type="button"
                  :aria-label="MEMBER_TEXT.moveUp(m.name)"
                  :title="MEMBER_TEXT.moveUp(m.name)"
                  :disabled="busy || index === 0"
                  @click="move(m.channelId, -1)"
                >
                  ↑
                </button>
                <button
                  class="btn quiet"
                  type="button"
                  :aria-label="MEMBER_TEXT.moveDown(m.name)"
                  :title="MEMBER_TEXT.moveDown(m.name)"
                  :disabled="busy || index === rows.length - 1"
                  @click="move(m.channelId, 1)"
                >
                  ↓
                </button>
              </td>
              <td>
                <span class="who-chip"><i :style="{ background: m.colorKey }"></i></span>
              </td>
              <td>
                {{ m.name }}
                <span v-if="m.isNew" class="chip waiting">{{ EDITING_TEXT.unsaved }}</span>
              </td>
              <td class="num sub">{{ m.activityStartDate }}</td>
              <td class="num sub">{{ m.activityEndDate ?? '—' }}</td>
              <td class="num sub">
                <span class="clip">{{ m.channelId }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- inert while a request is in flight: the list's 保存 already carries the draft as it was, and what is typed meanwhile would be cleared with it; a row's 保存, a 削除 or a read of the list is answered with saved values, which would meet a field typed in just then. -->
    <div v-if="activeFields" class="inspector" :inert="locked || undefined">
      <SplitHandle />
      <div class="inspector-head">
        <div>
          <h3>{{ newForm ? MEMBER_TEXT.addHeading : activeName }}</h3>
          <div v-if="!newForm" class="stack">
            <span class="chip" :class="{ published: activeEnded === null }">{{
              activeEnded === null ? '活動中' : '活動終了'
            }}</span>
            <span v-if="selectedAdded || editDirty" class="chip waiting">{{ EDITING_TEXT.unsaved }}</span>
          </div>
          <div v-else-if="editDirty" class="stack">
            <span class="chip waiting">{{ EDITING_TEXT.unsaved }}</span>
          </div>
        </div>
        <PreviewButton />
      </div>

      <div class="inspector-main" :class="{ 'with-preview': previewOpen }">
        <div class="inspector-body">
          <div v-if="errorMessage" :id="SAVE_ERROR_ID" class="panel flag">
            <h4>保存できません</h4>
            <div class="hint">{{ errorMessage }}</div>
          </div>

          <div class="field">
            <label for="f-cid">channel_id</label>
            <input v-if="newForm" id="f-cid" v-model="newForm.channelId" type="text" placeholder="UC…" />
            <input v-else id="f-cid" type="text" :value="selectedId" readonly />
            <div v-if="newForm" :id="LOOKUP_ID" class="lookup" aria-live="polite">
              <p v-if="lookupShown === 'loading'" class="lookup-row hint">
                <span class="lookup-icon" aria-hidden="true"></span>
                {{ LOOKUP_TEXT.loading }}
              </p>
              <div v-else-if="foundLookup" class="lookup-row">
                <MemberAvatar
                  :src="foundLookup.iconDataUrl"
                  :name="foundLookup.title"
                  :color="null"
                  :size="40"
                  :dark="false"
                />
                <div>
                  <div class="lookup-title">{{ foundLookup.title }}</div>
                </div>
              </div>
              <div v-else-if="lookupShown === 'notFound'" class="panel flag">
                <h4>{{ LOOKUP_TEXT.notFoundHeading }}</h4>
              </div>
              <div v-else-if="lookupShown === 'failed'" class="panel">
                <h4>{{ LOOKUP_TEXT.failedHeading }}</h4>
                <div class="stack">
                  <button class="btn" type="button" @click="checkChannel(newForm.channelId.trim())">
                    {{ LOOKUP_TEXT.retry }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="row2">
            <div class="field">
              <label for="f-name">名前</label>
              <input
                id="f-name"
                v-model="activeFields.name"
                type="text"
                :aria-invalid="errorField === 'name'"
                :aria-describedby="describedBy('name')"
              />
            </div>
            <div class="field">
              <label for="f-fullname">fullname</label>
              <input
                id="f-fullname"
                v-model="activeFields.fullname"
                type="text"
                :aria-invalid="errorField === 'fullname'"
                :aria-describedby="describedBy('fullname')"
              />
            </div>
          </div>

          <div class="row2">
            <div class="field">
              <label for="f-globalname">globalname</label>
              <input
                id="f-globalname"
                type="text"
                :value="activeFields.globalname ?? ''"
                :aria-invalid="errorField === 'globalname'"
                :aria-describedby="describedBy('globalname')"
                @input="setNullable('globalname', $event)"
              />
            </div>
            <div class="field">
              <label for="f-twitter">twitter</label>
              <input
                id="f-twitter"
                type="text"
                :value="activeFields.twitter ?? ''"
                :aria-invalid="errorField === 'twitter'"
                :aria-describedby="describedBy('twitter')"
                @input="setNullable('twitter', $event)"
              />
            </div>
          </div>

          <div class="field">
            <label for="f-twitch">twitch</label>
            <input
              id="f-twitch"
              type="text"
              :value="activeFields.twitch ?? ''"
              :aria-invalid="errorField === 'twitch'"
              :aria-describedby="describedBy('twitch')"
              @input="setNullable('twitch', $event)"
            />
          </div>

          <div class="row2">
            <div class="field">
              <label for="f-start">活動開始</label>
              <DateField
                id="f-start"
                v-model="activeFields.activityStartDate"
                :aria-invalid="errorField === 'activityStartDate'"
                :aria-describedby="describedBy('activityStartDate')"
              />
            </div>
            <div class="field">
              <label for="f-end">活動終了</label>
              <div class="date-note">
                <DateField
                  id="f-end"
                  :model-value="activeFields.activityEndDate ?? ''"
                  :aria-invalid="errorField === 'activityEndDate'"
                  :aria-describedby="endDescribedBy()"
                  @update:model-value="setEndDate"
                />
                <span v-if="activeFields.activityEndDate === null" :id="END_NOTE_ID" class="sub">活動中</span>
              </div>
            </div>
          </div>

          <div
            class="panel"
            :class="{
              flag:
                errorField === 'colorKey' ||
                errorField === 'colorSub' ||
                errorField === 'colorLight' ||
                errorField === 'colorBack',
            }"
          >
            <h4>色</h4>
            <div class="row2">
              <div v-for="box in COLOR_BOXES" :key="box.key" class="field">
                <label :for="box.id">{{ box.label }}</label>
                <div class="color-input">
                  <input
                    :id="box.id"
                    type="text"
                    placeholder="#RRGGBB"
                    :value="colorText(box.key)"
                    :aria-invalid="errorField === box.key"
                    :aria-describedby="describedBy(box.key)"
                    @input="activeFields[box.key] = ($event.target as HTMLInputElement).value"
                    @change="fixColor(box.key)"
                  />
                  <input
                    class="color-pick"
                    :class="{ unset: !isHexColor(colorText(box.key)) }"
                    type="color"
                    :value="pickerValue(colorText(box.key))"
                    :aria-label="MEMBER_TEXT.pickColor(box.label)"
                    :title="MEMBER_TEXT.pickColor(box.label)"
                    @input="pickColor(box.key, $event)"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
        <PreviewPane v-if="previewOpen">
          <MemberPreview
            :fields="activeFields"
            :channel-id="newForm ? newForm.channelId : (selectedId ?? '')"
            :has-icon="(selected?.thumbnailUrl ?? null) !== null"
          />
        </PreviewPane>
      </div>

      <div class="inspector-foot">
        <template v-if="newForm">
          <button
            class="btn primary"
            type="button"
            :disabled="locked || addBlocked"
            :aria-describedby="addBlocked ? LOOKUP_ID : undefined"
            @click="addToList"
          >
            {{ MEMBER_TEXT.addToList }}
          </button>
        </template>
        <template v-else-if="selectedAdded">
          <button class="btn danger" type="button" :disabled="locked" @click="removeAdded">
            {{ MEMBER_TEXT.removeAdded }}
          </button>
        </template>
        <template v-else>
          <button class="btn primary" type="button" :disabled="locked" @click="save">保存</button>
        </template>
        <button class="btn back quiet" type="button" :disabled="locked" @click="back">← 一覧</button>
        <template v-if="selected && !newForm">
          <span class="grow"></span>
          <span class="foot-sep" aria-hidden="true"></span>
          <template v-if="confirmingRemove">
            <button class="btn danger" type="button" :disabled="locked" @click="removeSaved">
              {{ MEMBER_TEXT.removeConfirm }}
            </button>
            <button class="btn quiet" type="button" :disabled="locked" @click="cancelRemove">
              {{ MEMBER_TEXT.removeCancel }}
            </button>
          </template>
          <button v-else class="btn danger" type="button" :disabled="locked" @click="askToRemove">
            {{ MEMBER_TEXT.remove }}
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 活動終了 and, while it is empty, 活動中 beside it (#319). */
.date-note {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* Sized by what 活動中 leaves it, not by its own 100%, which would push 活動中 out of the column. */
.date-note > input {
  flex: 1 1 0;
  width: 0;
  min-width: 0;
}

.date-note > .sub {
  flex: none;
  white-space: nowrap;
}

.move {
  white-space: nowrap;
}

.lookup p {
  margin: 0;
}

.lookup-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.lookup-title {
  font-weight: 700;
  overflow-wrap: anywhere;
}

/* The same size as the avatar it becomes, so the form does not move when the answer comes. */
.lookup-icon {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--k-line);
}

.move .btn {
  padding: 2px 8px;
  color: inherit;
}
</style>
