<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue';

import HelpLink from '../components/HelpLink.vue';
import SortHeader from '../components/SortHeader.vue';
import SplitHandle from '../components/SplitHandle.vue';
import { AdminApiError, deleteJson, errorDetail, getJson, putJson } from '../lib/api';
import { useCrumbDetail } from '../lib/crumb';
import {
  AVAILABILITIES,
  AVAILABILITY_LABEL,
  emptyOverrideFields,
  fieldForSaveError,
  fieldsOnReadAgain,
  savedOverrideFields,
  typedAfterWrite,
  overridesNothing,
  TYPE_LABEL,
  TYPES,
  VIDEO_SORT,
  videosQuery,
  type CollectedVideo,
  type OverrideFieldKey,
  type OverrideFormFields,
  type OverrideFormKey,
  type VideoOverride,
  type VideoSortKey,
} from '../lib/videos';
import { nextSort, type SortState } from '../lib/table-sort';
import { showToast } from '../lib/toast';
import { previewOpen } from '../lib/preview';

/**
 * 配信・動画 (#144's data screens task). The table lists every collected
 * video (`GET /admin/api/videos`, added alongside this screen - #158 only
 * gave this project `video_override`'s own CRUD, with no way to browse what
 * it could override). The edit panel shows each of title/type/availability
 * next to its collected value with a toggle, the same `.ov` row the mock
 * gives this screen; turning every toggle off and saving deletes the
 * override rather than sending a PUT that would itself be refused (400).
 */

const videos = ref<CollectedVideo[]>([]);
const overrideByVideoId = ref<Map<string, VideoOverride>>(new Map());
const loading = ref(false);
const loadError = ref<string | null>(null);
const q = ref('');
// The worker sorts (#322): it answers only the first page of the order asked
// for. The heading shows the sort of the rows on view, set when the answer
// for a new sort is shown; `requestedSort` is the latest asked for.
const sort = ref(VIDEO_SORT);
let requestedSort = VIDEO_SORT;

const selectedId = ref<string | null>(null);
const detail = ref(false);

const fields = ref<OverrideFormFields>(emptyOverrideFields());
const saving = ref(false);
const errorMessage = ref<string | null>(null);
const errorField = ref<OverrideFieldKey | null>(null);

// The open video when a read of the list left it out of what came back: the
// panel stays on it rather than moving to another video (#322, #332).
const heldVideo = ref<CollectedVideo | null>(null);
const selected = computed(
  () =>
    videos.value.find((v) => v.videoId === selectedId.value) ??
    (heldVideo.value?.videoId === selectedId.value ? heldVideo.value : null),
);
const selectedOverride = computed(() =>
  selectedId.value === null ? null : (overrideByVideoId.value.get(selectedId.value) ?? null),
);

// The fields a person typed into, toggled or chose since they were last
// saved: reading the list again leaves them as they are (lib/videos.ts's
// `fieldsOnReadAgain`). Only the panel's own controls add to it.
let typed = new Set<OverrideFormKey>();
// Counts the videos opened in the panel. What a save or a delete does to
// `typed` and to the message applies only while its own video is still the one open.
let opened = 0;

function markTyped(key: OverrideFormKey): void {
  typed.add(key);
}

/** Clears why the last write failed: when the next write starts, or another video opens. */
function clearError(): void {
  errorMessage.value = null;
  errorField.value = null;
}

/**
 * Sets the panel's fields for `video`, read again when it is `previous`.
 * A read again keeps why a write failed: it can come back after the failure (#333).
 */
function setFields(video: CollectedVideo | null, previous: CollectedVideo | null | undefined): void {
  if (video?.videoId !== previous?.videoId) {
    opened++;
    clearError();
  }

  const saved = savedOverrideFields(video === null ? null : (overrideByVideoId.value.get(video.videoId) ?? null));

  if (video !== null && video.videoId === previous?.videoId) {
    fields.value = fieldsOnReadAgain(fields.value, typed, saved);
  } else {
    typed = new Set();
    fields.value = saved;
  }
}

watch(selected, setFields);

async function fetchOverrides(): Promise<Map<string, VideoOverride>> {
  const body = await getJson<{ videoOverrides: VideoOverride[] }>('/video-overrides');

  return new Map(body.videoOverrides.map((o) => [o.videoId, o]));
}

// The search box debounces when load() starts, not how many are in flight -
// a load already waiting on a slow response is not cancelled by the next
// keystroke's timer, so two can still resolve out of order. Each call
// captures its own generation and only applies a response still on it.
let loadRequestId = 0;

/**
 * Reads the list. The open video stays open when it is not in what comes
 * back, whether a sort, a search, 再読み込み or a write read it (#322, #332).
 */
async function load(order: SortState<VideoSortKey> = requestedSort): Promise<void> {
  loading.value = true;
  loadError.value = null;
  requestedSort = order;

  const requestId = ++loadRequestId;

  try {
    const body = await getJson<{ videos: CollectedVideo[] }>(`/videos${videosQuery(q.value, order)}`);

    // Before videos.value changes, not after: that assignment is what fires
    // watch(selected, ...) below (selected depends on videos.value), and
    // that watcher reads overrideByVideoId.value directly rather than
    // through a computed of its own - so it would otherwise still see the
    // old map. Fetched but not committed until the generation check below,
    // so a stale response can't overwrite a newer load's already-committed map.
    const overrides = await fetchOverrides();

    if (requestId !== loadRequestId) return;

    // Held before the list changes, so the panel never sees its video go.
    if (selected.value !== null) heldVideo.value = selected.value;

    overrideByVideoId.value = overrides;
    videos.value = body.videos;
    sort.value = order;

    if (selectedId.value === null && videos.value.length > 0) {
      selectedId.value = videos.value[0]!.videoId;
    } else if (selectedId.value !== null && !videos.value.some((v) => v.videoId === selectedId.value)) {
      if (heldVideo.value?.videoId === selectedId.value) {
        // The held video is still the same object, so the watcher above does
        // not run: its override was read again all the same.
        setFields(heldVideo.value, heldVideo.value);
      } else {
        // No video was open to hold: the first row opens.
        heldVideo.value = null;
        selectedId.value = videos.value.length > 0 ? videos.value[0]!.videoId : null;
        detail.value = false;
      }
    }
  } catch (error) {
    if (requestId !== loadRequestId) return;

    requestedSort = sort.value;
    loadError.value = error instanceof AdminApiError ? error.message : String(error);
  } finally {
    if (requestId === loadRequestId) loading.value = false;
  }
}

function selectRow(videoId: string): void {
  // As the other screens hold the selection while a write is on its way.
  if (saving.value) return;

  heldVideo.value = null;
  selectedId.value = videoId;
  detail.value = true;
}

function back(): void {
  detail.value = false;
}

function toggle(key: OverrideFieldKey, collectedValue: string | null): void {
  markTyped(key);
  if (fields.value[key] === null) {
    fields.value[key] = collectedValue ?? '';
  } else {
    fields.value[key] = null;
  }
}

/**
 * After a write went through: a field stored as it was sent is no longer
 * typed into, so the list read next gives it what was stored; one typed into
 * after the write was sent stays. A delete stores nothing typed, and lets go
 * of every field. Not when another video was opened meanwhile.
 */
function typedOnceWritten(sent: OverrideFormFields | null, openedAt: number): void {
  if (openedAt !== opened) return;

  typed = sent === null ? new Set() : typedAfterWrite(typed, fields.value, sent);
}

async function save(): Promise<void> {
  if (selectedId.value === null) return;

  saving.value = true;
  clearError();

  // What is sent: a field typed into after this stays typed into (`typedOnceWritten`).
  const sent = { ...fields.value };
  const openedAt = opened;

  try {
    if (overridesNothing(sent)) {
      if (overrideByVideoId.value.has(selectedId.value)) {
        await deleteJson(`/video-overrides/${encodeURIComponent(selectedId.value)}`);
        showToast('上書きを削除しました');
      }
    } else {
      await putJson(`/video-overrides/${encodeURIComponent(selectedId.value)}`, sent);
      showToast('保存しました');
    }

    typedOnceWritten(overridesNothing(sent) ? null : sent, openedAt);
    await load();
  } catch (error) {
    if (openedAt !== opened) return;

    if (error instanceof AdminApiError) {
      errorMessage.value = error.message;
      errorField.value = fieldForSaveError(errorDetail(error));
    } else {
      errorMessage.value = String(error);
    }
  } finally {
    saving.value = false;
  }
}

async function removeOverride(): Promise<void> {
  if (selectedId.value === null) return;

  saving.value = true;
  clearError();

  const openedAt = opened;

  try {
    await deleteJson(`/video-overrides/${encodeURIComponent(selectedId.value)}`);
    typedOnceWritten(null, openedAt);
    await load();
    showToast('上書きを削除しました');
  } catch (error) {
    if (openedAt !== opened) return;

    errorMessage.value = error instanceof AdminApiError ? error.message : String(error);
  } finally {
    saving.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;

watch(q, () => {
  if (searchTimer !== null) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => load(), 300);
});

// The open video stays open, and what was typed into it stays, whichever
// page the new order brings. Not while a save is on its way: its own read
// of the list would be dropped for the sort's.
function sortBy(key: VideoSortKey): void {
  if (saving.value) return;

  void load(nextSort(requestedSort, key));
}

onMounted(() => load());

useCrumbDetail(() => (selected.value ? (selectedOverride.value?.title ?? selected.value.title) : null));

import PreviewButton from '../components/PreviewButton.vue';
import PreviewPane from '../components/PreviewPane.vue';

const VideoPreview = defineAsyncComponent(() => import('../components/previews/VideoPreview.vue'));
</script>

<template>
  <div class="main" :class="{ detail }">
    <div class="pane">
      <div class="toolbar">
        <h2>配信・動画</h2>
        <HelpLink section="videos" />
        <span class="chip">収集した記録</span>
        <!-- Held while a save is on its way, as the headings are: its own read of the list would be dropped for the search's. -->
        <input
          v-model="q"
          type="text"
          class="btn"
          placeholder="タイトルで絞り込み"
          aria-label="タイトルで絞り込み"
          :disabled="saving"
        />
        <span class="grow"></span>
        <span class="sub num">{{ videos.length }} 件</span>
      </div>
      <div class="scroller">
        <div v-if="loadError" class="empty-note">
          <b>読み込みに失敗しました</b>
          <div class="sub">{{ loadError }}</div>
          <button class="btn quiet" type="button" :disabled="loading || saving" @click="load()">再読み込み</button>
        </div>
        <table class="grid">
          <thead>
            <tr>
              <SortHeader column="title" :current="sort" :disabled="saving" @sort="sortBy">タイトル</SortHeader>
              <SortHeader column="publishedAt" :current="sort" :disabled="saving" @sort="sortBy">公開</SortHeader>
              <SortHeader column="type" :current="sort" :disabled="saving" @sort="sortBy">種別</SortHeader>
              <SortHeader column="availability" :current="sort" :disabled="saving" @sort="sortBy">公開状況</SortHeader>
              <SortHeader column="override" :current="sort" :disabled="saving" @sort="sortBy">上書き</SortHeader>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="v in videos"
              :key="v.videoId"
              :aria-selected="v.videoId === selectedId"
              tabindex="0"
              @click="selectRow(v.videoId)"
              @keydown.enter="selectRow(v.videoId)"
              @keydown.space.prevent="selectRow(v.videoId)"
            >
              <td>
                <span class="clip">{{ v.title }}</span>
              </td>
              <td class="num sub">{{ v.publishedAt.slice(0, 10) }}</td>
              <td>
                <span class="sub">{{ v.type ? TYPE_LABEL[v.type] : '—' }}</span>
              </td>
              <td>
                <span class="sub">{{ AVAILABILITY_LABEL[v.availability] }}</span>
              </td>
              <td><span v-if="v.hasOverride" class="chip review">上書きあり</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="selected" class="inspector">
      <SplitHandle />
      <div class="inspector-head">
        <div>
          <h3>{{ selectedOverride?.title ?? selected.title }}</h3>
          <div class="stack">
            <span class="num sub">{{ selected.videoId }}</span>
          </div>
        </div>
        <PreviewButton />
      </div>

      <div class="inspector-main" :class="{ 'with-preview': previewOpen }">
        <div class="inspector-body">
          <div v-if="errorMessage" class="panel flag">
            <h4>保存できません</h4>
            <div class="hint">{{ errorMessage }}</div>
          </div>

          <div
            class="panel"
            :class="{ flag: errorField === 'title' || errorField === 'type' || errorField === 'availability' }"
          >
            <h4>収集した値と上書き</h4>

            <div class="ov">
              <span class="k">タイトル</span>
              <span class="vals">
                <span class="collected" :class="{ struck: fields.title !== null }">{{ selected.title }}</span>
                <input
                  v-if="fields.title !== null"
                  v-model="fields.title"
                  type="text"
                  aria-label="タイトルの上書き"
                  @input="markTyped('title')"
                />
              </span>
              <button
                class="toggle"
                type="button"
                :aria-pressed="fields.title !== null"
                aria-label="タイトルの上書き"
                @click="toggle('title', selected.title)"
              ></button>
            </div>

            <div class="ov">
              <span class="k">種別</span>
              <span class="vals">
                <span class="collected" :class="{ struck: fields.type !== null }">{{
                  selected.type ? TYPE_LABEL[selected.type] : '—'
                }}</span>
                <select
                  v-if="fields.type !== null"
                  v-model="fields.type"
                  aria-label="種別の上書き"
                  @change="markTyped('type')"
                >
                  <option v-for="t in TYPES" :key="t" :value="t">{{ TYPE_LABEL[t] }}</option>
                </select>
              </span>
              <button
                class="toggle"
                type="button"
                :aria-pressed="fields.type !== null"
                aria-label="種別を上書きする"
                @click="toggle('type', selected.type)"
              ></button>
            </div>

            <div class="ov">
              <span class="k">公開状況</span>
              <span class="vals">
                <span class="collected" :class="{ struck: fields.availability !== null }">{{
                  AVAILABILITY_LABEL[selected.availability]
                }}</span>
                <select
                  v-if="fields.availability !== null"
                  v-model="fields.availability"
                  aria-label="公開状況の上書き"
                  @change="markTyped('availability')"
                >
                  <option v-for="a in AVAILABILITIES" :key="a" :value="a">{{ AVAILABILITY_LABEL[a] }}</option>
                </select>
              </span>
              <button
                class="toggle"
                type="button"
                :aria-pressed="fields.availability !== null"
                aria-label="公開状況を上書きする"
                @click="toggle('availability', selected.availability)"
              ></button>
            </div>
          </div>

          <div class="field">
            <label for="f-memo">メモ（非公開）</label>
            <textarea id="f-memo" v-model="fields.memo" @input="markTyped('memo')"></textarea>
          </div>
        </div>
        <PreviewPane v-if="previewOpen">
          <VideoPreview :video="selected" :fields="fields" />
        </PreviewPane>
      </div>

      <div class="inspector-foot">
        <button class="btn primary" type="button" :disabled="saving" @click="save">保存</button>
        <button class="btn back quiet" type="button" @click="back">← 一覧</button>
        <span class="grow"></span>
        <template v-if="selectedOverride">
          <span class="foot-sep" aria-hidden="true"></span>
          <button class="btn danger" type="button" :disabled="saving" @click="removeOverride">上書きを削除</button>
        </template>
      </div>
    </div>
  </div>
</template>
