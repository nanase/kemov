<script setup lang="ts">
import { computed, defineAsyncComponent, ref, toRaw, watch } from 'vue';

import {
  emptyFormFields,
  kindLabel,
  KINDS,
  toFormFields,
  withLeadsAmongMembers,
  type EventFieldKey,
  type EventFormFields,
  type FootprintsEvent,
  type FootprintsMember,
} from '../lib/footprints';
import { deleteJson, postJson, putJson } from '../lib/api';
import { useCrumbDetail } from '../lib/crumb';
import { EDITING_TEXT, fieldsAfterSave, removePath, sameFields, writeBody } from '../lib/editing';
import { footprintsAnswerFor, isChangedSincePublish, type FootprintsPending } from '../lib/footprints-publish';
import {
  BAND_NOTE_ID,
  bandReasonId,
  bandReasonIds,
  liveMarkFor,
  publishFootFor,
  PUBLISH_TEXT,
  sentFieldsSaved,
  type AnsweredAction,
  type PublishAction,
  type PublishBand,
} from '../lib/publishing';
import { judgeEventSources, markLabel, shortWhateverTheWhitelist, SOURCE_TEXT } from '../lib/footprints-sources';
import { refreshSidebarDrafts } from '../lib/sidebar-drafts';
import { dateForPrecision } from '../lib/date-field';
import { previewOpen } from '../lib/preview';
import { todayJst } from '../lib/snapshots';
import { showToast } from '../lib/toast';
import { confirmDiscard, useUnsavedGuard } from '../lib/unsaved-guard';

import DateField from './DateField.vue';
import DeleteButton from './DeleteButton.vue';
import SplitHandle from './SplitHandle.vue';

/**
 * 編集パネル for one あしあと row (#144), or for a new one when `event` is
 * null. A new event is not created until it is saved (#277's 6-12), the same
 * as a new 登録者数の節目.
 *
 * `event` is the row the table already fetched - `present()` in
 * `worker/src/admin/footprints.ts` already carries every field this panel
 * edits, so this does not fetch it again. The panel keeps its own editable
 * copy (`fields`), and never writes back into `event` itself - the table's
 * own row only changes once the parent refetches.
 *
 * Whether the sources are enough is judged as they are typed (#277's
 * decision 2a), by the same rule publishing uses for the public timeline's
 * 「出典の確認待ち」. Nothing is judged while `whitelist` is unknown, and the
 * panel says so when it could not be read (`whitelistFailed`).
 */
const props = withDefaults(
  defineProps<{
    event: FootprintsEvent | null;
    members: FootprintsMember[];
    /** `GET /footprints/pending`, or null when it could not be read. */
    pending: FootprintsPending | null;
    /** The 出典ホワイトリスト's prefixes, or null when they could not be read. */
    whitelist: readonly string[] | null;
    /** True when `whitelist` is null because it could not be read, not because it is on its way. */
    whitelistFailed?: boolean;
  }>(),
  { whitelistFailed: false },
);
const emit = defineEmits<{ changed: []; created: [eventId: number]; back: []; busy: [busy: boolean] }>();

// Taken once: a blank row opened before midnight must not turn unsaved at it.
const blank = emptyFormFields(todayJst());

function initialFields(): EventFormFields {
  return props.event === null ? structuredClone(blank) : toFormFields(props.event);
}

const fields = ref<EventFormFields>(initialFields());

useCrumbDetail(() => fields.value.title);

const saving = ref(false);
// The page keeps this panel open while a request is on its way: an unmounted
// panel's `changed` reaches nobody, and the table would keep the row as it was.
watch(saving, (busy) => emit('busy', busy));
const band = ref<PublishBand | null>(null);
const invalidFields = ref<readonly EventFieldKey[]>([]);
/** The fields typed in that another screen changed too, found when the row was read again (`fieldsOnReload`). */
const clashes = ref<readonly (keyof EventFormFields)[]>([]);
/** What the last request sent, when it saved it (`sentFieldsSaved`): the read after it follows the row as the worker saved it (`fieldsAfterSave`). */
let savedSent: EventFormFields | null = null;
const memberPickerOpen = ref(false);

/** Against the saved row, or a new row's blank fields: the 未保存 chip, and what asks before they are thrown away. */
const dirty = computed(() => !sameFields(fields.value, initialFields()));

useUnsavedGuard(
  () => dirty.value,
  () => {
    // What was thrown away was typed over the row as shown, not over a save
    // the next read would answer (`savedSent`).
    savedSent = null;
    fields.value = initialFields();
  },
);

// A refetch hands the same row back as a new object. The fields follow what
// is saved now, but keep what is typed (#304): a save another screen's
// change refused would otherwise lose it. After a request that saved them
// (`savedSent`), they are the row as saved, but for what was typed since.
// A lead is kept only while it is a member (`withLeadsAmongMembers`). The
// band is left alone: a refetch follows a refused publish too, and the band
// is still the answer to it. Selecting another row mounts a new panel (the
// page keys it by id), which starts clean.
watch(
  () => props.event,
  (after, before) => {
    if (after === null || before === null || after.eventId !== before.eventId) {
      savedSent = null;
      fields.value = initialFields();
      clashes.value = [];

      return;
    }

    const reloaded = fieldsAfterSave(fields.value, toFormFields(before), toFormFields(after), savedSent);

    savedSent = null;
    fields.value = withLeadsAmongMembers(reloaded.fields);
    clashes.value = reloaded.clashes;
  },
);

const eventId = computed(() => props.event?.eventId ?? null);
const changedSincePublish = computed(
  () => props.event?.status === 'published' && isChangedSincePublish(props.pending, props.event.eventId),
);
const mark = computed(() => (props.event === null ? null : liveMarkFor(props.event.status)));
const foot = computed(() => publishFootFor(props.event?.status ?? 'draft'));
const selectedMembers = computed(() =>
  fields.value.channelIds.map((channelId) => ({
    channelId,
    member: props.members.find((m) => m.channelId === channelId),
  })),
);

/**
 * 日付の精度 as chosen, with the date beside it made to fit it (#319,
 * `dateForPrecision`). Only a choice made here changes the date: a precision
 * a refetch brings in leaves a date that was typed as it is.
 */
function choosePrecision(precision: string): void {
  fields.value.datePrecision = precision;
  fields.value.startDate = dateForPrecision(fields.value.startDate, precision);
}

function invalid(field: keyof EventFormFields): boolean {
  return (invalidFields.value as readonly string[]).includes(field) || clashes.value.includes(field);
}

function reasonIds(field: keyof EventFormFields): string | undefined {
  return bandReasonIds<keyof EventFormFields>(band.value, [...invalidFields.value, ...clashes.value], field);
}

function toggleMember(channelId: string): void {
  const at = fields.value.channelIds.indexOf(channelId);

  if (at === -1) fields.value.channelIds.push(channelId);
  else {
    fields.value.channelIds.splice(at, 1);
    // A lead is one of the members, so leaving the members leaves the leads too.
    fields.value.leadChannelIds = fields.value.leadChannelIds.filter((id) => id !== channelId);
  }
}

function toggleLead(channelId: string): void {
  const at = fields.value.leadChannelIds.indexOf(channelId);

  if (at === -1) fields.value.leadChannelIds.push(channelId);
  else fields.value.leadChannelIds.splice(at, 1);
}

/** How the sources stand, or null while the whitelist is unknown. */
const judgement = computed(() => (props.whitelist === null ? null : judgeEventSources(fields.value, props.whitelist)));
const sourcesShort = computed(() => judgement.value !== null && !judgement.value.enough);
// The preview's 「出典の確認待ち」: while the whitelist is unknown, only when it is short whatever the list says.
const previewSourcePending = computed(() =>
  judgement.value === null ? shortWhateverTheWhitelist(fields.value) : !judgement.value.enough,
);

function sourcesDescribedBy(): string | undefined {
  const judged = judgement.value !== null || props.whitelistFailed;
  const ids = [reasonIds('sources'), judged ? 'f-sources-judgement' : undefined];

  return ids.filter((id) => id !== undefined).join(' ') || undefined;
}

/** A debut with no lead cannot be published (footprints-publish.ts), so the panel says so before 公開 does. */
const needsLead = computed(() => fields.value.kind === 'debut' && fields.value.leadChannelIds.length === 0);

function addSource(): void {
  fields.value.sources.push({ url: '', title: null });
}

function removeSource(index: number): void {
  fields.value.sources.splice(index, 1);
}

/** The request behind each button. Each sends the fields as they stand; the worker saves them in the same request. */
function send(action: PublishAction): Promise<unknown> {
  const path = `/footprints/events/${eventId.value}`;
  const body = writeBody(fields.value, props.event!);

  if (action === 'save') return putJson(path, body);

  return postJson(`${path}/${action}`, body);
}

/**
 * Runs `request`, then says what came of it (`footprintsAnswerFor`): a toast
 * when it went through, otherwise the band above the fields and the fields
 * it names marked. The table is read again whenever the row may have
 * changed, a refusal that saved a draft's fields included.
 */
async function run(action: AnsweredAction, request: () => Promise<unknown>): Promise<void> {
  if (saving.value) return;

  const status = props.event?.status ?? null;
  const sent = structuredClone(toRaw(fields.value));
  let error: unknown = null;

  saving.value = true;
  band.value = null;
  invalidFields.value = [];
  clashes.value = [];

  try {
    await request();
  } catch (caught) {
    error = caught;
  } finally {
    saving.value = false;
  }

  const answer = footprintsAnswerFor(action, status, error);

  // One that saved nothing keeps the last save's: no read may have answered it yet.
  if (sentFieldsSaved(error)) savedSent = sent;

  if (answer.kind === 'done') {
    emit('changed');
    void refreshSidebarDrafts();
    showToast(answer.toast);

    return;
  }

  band.value = answer.band;
  invalidFields.value = answer.fields;

  if (answer.changed) {
    emit('changed');
    void refreshSidebarDrafts();
  }
}

function act(action: PublishAction): Promise<void> {
  return run(action, () => send(action));
}

/** A new row's 保存: creates it, and the page opens it once the table has it. */
async function create(): Promise<void> {
  if (saving.value) return;

  saving.value = true;
  band.value = null;
  invalidFields.value = [];

  try {
    const body = await postJson<{ event: { eventId: number } }>('/footprints/events', fields.value);

    void refreshSidebarDrafts();
    emit('created', body.event.eventId);
  } catch (error) {
    const answer = footprintsAnswerFor('save', null, error);

    if (answer.kind === 'band') {
      band.value = answer.band;
      invalidFields.value = answer.fields;
    }
  } finally {
    saving.value = false;
  }
}

function remove(): Promise<void> {
  return run('delete', () => deleteJson(removePath(`/footprints/events/${eventId.value}`, props.event!)));
}

/** ← 一覧 and a new row's キャンセル: on a narrow screen the panel stays behind the list, so what is let go here is thrown away, not kept for later. */
function back(): void {
  if (confirmDiscard()) emit('back');
}

import PreviewButton from './PreviewButton.vue';
import PreviewPane from './PreviewPane.vue';

const FootprintsPreview = defineAsyncComponent(() => import('./previews/FootprintsPreview.vue'));
</script>

<template>
  <div class="inspector">
    <SplitHandle />
    <div class="inspector-head">
      <div>
        <h3>{{ fields.title || '（無題）' }}</h3>
        <div class="stack">
          <span v-if="mark" class="chip" :class="mark.tone">{{ mark.label }}</span>
          <span class="chip kind">{{ kindLabel(fields.kind) }}</span>
          <span v-if="dirty" class="chip waiting">{{ EDITING_TEXT.unsaved }}</span>
        </div>
      </div>
      <PreviewButton />
    </div>

    <div class="inspector-main" :class="{ 'with-preview': previewOpen }">
      <!-- inert while a request is on its way: it already carries the fields as they were, and its answer opens the saved row or puts the saved fields back over anything typed meanwhile. -->
      <div class="inspector-body" :inert="saving || undefined">
        <div v-if="band" class="panel flag" role="alert">
          <h4>{{ band.title }}</h4>
          <ul v-if="band.lines.length > 0" class="reasons">
            <li v-for="(line, i) in band.lines" :id="bandReasonId(i)" :key="i">{{ line }}</li>
          </ul>
          <div v-if="band.note" :id="BAND_NOTE_ID" class="hint">{{ band.note }}</div>
        </div>

        <div v-if="changedSincePublish" class="panel flag">
          <h4>{{ PUBLISH_TEXT.changedTitle }}</h4>
        </div>

        <div class="row2">
          <div class="field">
            <label for="f-date">日付</label>
            <DateField
              id="f-date"
              v-model="fields.startDate"
              :precision="fields.datePrecision"
              :aria-invalid="invalid('startDate')"
              :aria-describedby="reasonIds('startDate')"
            />
          </div>
          <div class="field">
            <label for="f-prec">日付の精度</label>
            <select
              id="f-prec"
              :value="fields.datePrecision"
              :aria-invalid="invalid('datePrecision')"
              :aria-describedby="reasonIds('datePrecision')"
              @change="choosePrecision(($event.target as HTMLSelectElement).value)"
            >
              <option value="day">年月日</option>
              <option value="month">年月</option>
            </select>
          </div>
        </div>

        <div class="field span2">
          <label for="f-title">タイトル</label>
          <input
            id="f-title"
            v-model="fields.title"
            type="text"
            :aria-invalid="invalid('title')"
            :aria-describedby="reasonIds('title')"
          />
        </div>

        <div v-if="event" class="field">
          <label for="f-eid">event_id</label>
          <input id="f-eid" type="text" :value="event.eventId" readonly />
        </div>

        <div class="row2">
          <div class="field">
            <label for="f-kind">種類</label>
            <select
              id="f-kind"
              v-model="fields.kind"
              :aria-invalid="invalid('kind')"
              :aria-describedby="reasonIds('kind')"
            >
              <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
            </select>
          </div>
          <div class="field">
            <label for="f-place">場所</label>
            <input
              id="f-place"
              v-model="fields.place"
              type="text"
              :aria-invalid="invalid('place')"
              :aria-describedby="reasonIds('place')"
            />
          </div>
        </div>

        <div class="field">
          <label id="f-members-label">関連メンバー</label>
          <div
            class="stack"
            role="group"
            aria-labelledby="f-members-label"
            :aria-invalid="invalid('channelIds')"
            :aria-describedby="reasonIds('channelIds')"
          >
            <span v-if="selectedMembers.length === 0" class="sub">未設定</span>
            <span v-for="entry in selectedMembers" v-else :key="entry.channelId" class="who-chip">
              <i :style="{ background: entry.member?.colorKey ?? '#9b9289' }"></i>
              <span class="sub">{{ entry.member?.name ?? entry.channelId }}</span>
            </span>
            <button class="btn quiet" type="button" @click="memberPickerOpen = true">＋ 選択</button>
          </div>
        </div>

        <div
          v-if="selectedMembers.length > 0 || fields.kind === 'debut'"
          class="panel span2"
          :class="{ flag: needsLead || invalid('leadChannelIds') }"
          role="group"
          aria-labelledby="f-lead-title"
          :aria-describedby="reasonIds('leadChannelIds')"
        >
          <h4 id="f-lead-title">主役</h4>
          <div v-if="selectedMembers.length > 0" class="stack">
            <div class="seg" role="group" aria-label="主役">
              <button
                v-for="entry in selectedMembers"
                :key="entry.channelId"
                type="button"
                :aria-pressed="fields.leadChannelIds.includes(entry.channelId)"
                @click="toggleLead(entry.channelId)"
              >
                {{ entry.member?.name ?? entry.channelId }}
              </button>
            </div>
          </div>
          <div v-if="selectedMembers.length === 0" class="hint">関連メンバーが選択されていません</div>
          <div v-else-if="needsLead" class="hint">デビューには主役が必要です</div>
        </div>

        <div class="field">
          <label for="f-supplement">補足</label>
          <textarea
            id="f-supplement"
            v-model="fields.supplement"
            :aria-invalid="invalid('supplement')"
            :aria-describedby="reasonIds('supplement')"
          ></textarea>
        </div>

        <div class="field">
          <label for="f-memo">メモ（非公開）</label>
          <textarea
            id="f-memo"
            v-model="fields.memo"
            :aria-invalid="invalid('memo')"
            :aria-describedby="reasonIds('memo')"
          ></textarea>
        </div>

        <div
          class="panel"
          :class="{ flag: invalid('sources'), 'flag-src': sourcesShort && !invalid('sources') }"
          role="group"
          aria-labelledby="f-sources-title"
          :aria-describedby="sourcesDescribedBy()"
        >
          <h4 id="f-sources-title">{{ sourcesShort ? SOURCE_TEXT.shortTitle : '出典' }}</h4>
          <div v-for="(source, i) in fields.sources" :key="i" class="source-row">
            <input v-model="source.url" type="text" placeholder="https://..." aria-label="出典の URL" />
            <input v-model="source.title" type="text" placeholder="タイトル（省略可）" aria-label="出典のタイトル" />
            <button class="row-del" type="button" aria-label="この出典を削除" @click="removeSource(i)">&times;</button>
            <span
              v-if="judgement && markLabel(judgement.marks[i]!)"
              class="chip source-mark"
              :class="judgement.marks[i]!.kind === 'whitelist' ? 'published' : 'kind'"
              >{{ markLabel(judgement.marks[i]!) }}</span
            >
          </div>
          <template v-if="judgement">
            <div v-if="judgement.enough" id="f-sources-judgement" class="src-ok">{{ SOURCE_TEXT.enough }}</div>
            <div v-else id="f-sources-judgement" class="hint">{{ SOURCE_TEXT.shortBody }}</div>
          </template>
          <div v-else-if="whitelistFailed" id="f-sources-judgement" class="src-err">
            {{ SOURCE_TEXT.whitelistUnreadable }}
          </div>
          <div>
            <button class="btn quiet" type="button" @click="addSource">＋ 出典を追加</button>
          </div>
        </div>

        <div class="field">
          <label for="f-video">動画 ID</label>
          <input
            id="f-video"
            v-model="fields.videoId"
            type="text"
            :aria-invalid="invalid('videoId')"
            :aria-describedby="reasonIds('videoId')"
          />
        </div>

        <div
          class="panel"
          :class="{ flag: invalid('emphasized') }"
          role="group"
          aria-labelledby="f-size-title"
          :aria-describedby="reasonIds('emphasized')"
        >
          <h4 id="f-size-title">年表での大きさ</h4>
          <div class="switch-row">
            <button
              class="toggle"
              type="button"
              :aria-pressed="fields.emphasized"
              aria-label="年表で大きく表示"
              @click="fields.emphasized = !fields.emphasized"
            ></button>
            <span class="sub">{{ fields.emphasized ? '大きい' : '通常' }}</span>
          </div>
        </div>
      </div>
      <PreviewPane v-if="previewOpen">
        <FootprintsPreview :fields="fields" :event-id="eventId ?? 0" :source-pending="previewSourcePending" />
      </PreviewPane>
    </div>

    <div v-if="event === null" class="inspector-foot">
      <button class="btn primary" type="button" :disabled="saving" @click="create">保存</button>
      <span class="grow"></span>
      <button class="btn quiet" type="button" :disabled="saving" @click="back">キャンセル</button>
    </div>
    <div v-else class="inspector-foot">
      <button
        v-for="(button, i) in foot.actions"
        :key="button.action"
        class="btn"
        :class="{ primary: i === 0 }"
        type="button"
        :disabled="saving"
        @click="act(button.action)"
      >
        {{ button.label }}
      </button>
      <button class="btn back quiet" type="button" @click="back">← 一覧</button>
      <span class="grow"></span>
      <span class="foot-sep" aria-hidden="true"></span>
      <DeleteButton :disabled="saving || foot.deleteDisabled" @remove="remove" />
      <span v-if="foot.deleteReason" class="hint">{{ foot.deleteReason }}</span>
    </div>

    <div v-if="memberPickerOpen" class="picker" @mousedown.self="memberPickerOpen = false">
      <div class="picker-box" role="dialog" aria-label="メンバーの選択">
        <div class="picker-head">メンバーの選択</div>
        <div class="picker-body">
          <label v-for="m in props.members" :key="m.channelId" class="picker-row">
            <input
              type="checkbox"
              :checked="fields.channelIds.includes(m.channelId)"
              @change="toggleMember(m.channelId)"
            />
            <span class="who-chip"
              ><i :style="{ background: m.colorKey }"></i><span class="sub">{{ m.name }}</span></span
            >
          </label>
          <div v-if="props.members.length === 0" class="sub">メンバーがいません</div>
        </div>
        <div class="picker-foot">
          <button class="btn primary" type="button" @click="memberPickerOpen = false">閉じる</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Short of sources: the flag colours, kept to the panel's own column (.flag takes a whole row). */
.panel.flag-src {
  border-color: var(--a-flag);
  background: var(--a-flag-soft);
}

.panel.flag-src > h4 {
  color: var(--a-flag);
}

/* The members picked, marked when another screen changed them too (`clashes`). */
.stack[aria-invalid='true'] {
  padding: 4px;
  border: 1px solid;
  border-radius: 6px;
}

/* The chip saying how a source counts goes under its URL and title, so a long one does not narrow the URL. */
.source-row {
  row-gap: 4px;
}

.source-mark {
  grid-column: 1 / 3;
  justify-self: start;
}

.src-ok {
  color: var(--k-ok);
  font-size: var(--a-small);
  font-weight: 700;
}

.src-err {
  color: var(--a-danger);
  font-size: var(--a-small);
}

/* The reasons a publish was refused, one each, as the worker gave them. */
.reasons {
  margin: 0;
  padding-left: 1.2em;
  color: var(--k-text-2);
  font-size: var(--a-small);
}
</style>
