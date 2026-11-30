<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import DateField from '../components/DateField.vue';
import SortHeader from '../components/SortHeader.vue';
import SplitHandle from '../components/SplitHandle.vue';
import { AdminApiError, getJson } from '../lib/api';
import { useCrumbDetail } from '../lib/crumb';
import {
  ACTIONS,
  actionLabel,
  ENTITIES,
  entityLabel,
  formatBytes,
  PUBLICATION_COLUMNS,
  PUBLICATION_SORT,
  REVISION_SORT,
  revisionsQuery,
  targetLabel,
  type Publication,
  type Revision,
  type RevisionListItem,
  type RevisionSortKey,
} from '../lib/revisions';
import { nextSort, useTableSort, type SortState } from '../lib/table-sort';
import { jstClock } from '../lib/snapshots';

/**
 * 運用 > 版の履歴 (#144's task 13) - GET /admin/api/revisions[/:id] and
 * GET /admin/api/publications (added alongside this screen). `revision` is
 * append-only (#141's design), so this screen only ever reads; there is
 * nothing here to save.
 */

const revisions = ref<RevisionListItem[]>([]);
const publications = ref<Publication[]>([]);
const loading = ref(false);
const loadError = ref<string | null>(null);
const publicationsLoadError = ref<string | null>(null);

const entityFilter = ref('');
const actionFilter = ref('');
const fromFilter = ref('');
const toFilter = ref('');
// The history is sorted by the worker, which answers only its first page;
// 公開の記録 comes whole and is sorted here (#322).
// The heading shows the sort of the rows on view: it changes when the answer
// for a new sort is shown, not when the request goes, so a failed request
// leaves the heading and the rows agreeing. `requestedSort` is the latest asked
// for and `shownSort` the one of the rows on view, both null until a heading
// is pressed: the history then comes in its own order (lib/revisions.ts).
const revisionSort = ref(REVISION_SORT);
let requestedSort: SortState<RevisionSortKey> | null = null;
let shownSort: SortState<RevisionSortKey> | null = null;
const {
  sort: publicationSort,
  sorted: sortedPublications,
  sortBy: sortPublicationsBy,
} = useTableSort(() => publications.value, PUBLICATION_COLUMNS, PUBLICATION_SORT);

// A date is read a moment after it last changed (#319): typing a year into a
// date field makes a whole date of each digit - 0002, 0020, 0202, 2026 - and
// each would otherwise be asked for.
const DATE_FILTER_DELAY_MS = 300;
let dateFilterTimer: ReturnType<typeof setTimeout> | undefined;

// A heading pressed while a date waits to be read sends that date with it:
// `loadRevisions` reads the filters as they are, so the wait is ended rather
// than left to send the date again. One request for both leaves no answer
// for one without the other, and a refusal puts back the sort as it does
// for any other (#322).
function sortRevisionsBy(key: RevisionSortKey): void {
  clearTimeout(dateFilterTimer);
  void loadRevisions(nextSort(requestedSort ?? REVISION_SORT, key));
}

const selectedId = ref<number | null>(null);
const detail = ref<Revision | null>(null);
const detailError = ref<string | null>(null);
const detailLoading = ref(false);

// Changing a filter mid-request starts a second, overlapping GET /revisions -
// without this, a slower earlier response can resolve after a faster later
// one and overwrite the list with results for a filter that is no longer
// selected. Each call captures its own generation and only applies a
// response still on the latest one.
let revisionsGeneration = 0;

async function loadRevisions(sort: SortState<RevisionSortKey> | null = requestedSort): Promise<void> {
  loading.value = true;
  loadError.value = null;
  requestedSort = sort;

  const generation = ++revisionsGeneration;

  try {
    const qs = revisionsQuery(
      {
        entity: entityFilter.value === '' ? null : entityFilter.value,
        action: actionFilter.value === '' ? null : actionFilter.value,
        from: fromFilter.value === '' ? null : fromFilter.value,
        to: toFilter.value === '' ? null : toFilter.value,
      },
      sort,
    );
    const body = await getJson<{ revisions: RevisionListItem[] }>(`/revisions${qs}`);

    if (generation !== revisionsGeneration) return;

    revisions.value = body.revisions;
    shownSort = sort;
    revisionSort.value = sort ?? REVISION_SORT;
  } catch (error) {
    if (generation !== revisionsGeneration) return;

    requestedSort = shownSort;

    loadError.value = error instanceof AdminApiError ? error.message : String(error);
  } finally {
    if (generation === revisionsGeneration) loading.value = false;
  }
}

async function loadPublications(): Promise<void> {
  publicationsLoadError.value = null;

  try {
    const body = await getJson<{ publications: Publication[] }>('/publications');

    publications.value = body.publications;
  } catch (error) {
    // Leaves `publications` as it was rather than clearing it to [] - an
    // empty table here reads as "nothing has ever been published", when the
    // truth is this request failed.
    publicationsLoadError.value = error instanceof AdminApiError ? error.message : String(error);
  }
}

async function selectRevision(revisionId: number): Promise<void> {
  selectedId.value = revisionId;
  detail.value = null;
  detailError.value = null;
  detailLoading.value = true;

  try {
    const body = await getJson<{ revision: Revision }>(`/revisions/${revisionId}`);

    // Selecting a different row before this resolves must not let this
    // response - for the row no longer selected - overwrite what the newer
    // selection already loaded.
    if (selectedId.value !== revisionId) return;

    detail.value = body.revision;
  } catch (error) {
    if (selectedId.value !== revisionId) return;

    detailError.value = error instanceof AdminApiError ? error.message : String(error);
  } finally {
    if (selectedId.value === revisionId) detailLoading.value = false;
  }
}

const bodyEntries = computed(() =>
  detail.value?.body === null || detail.value?.body === undefined ? [] : Object.entries(detail.value.body),
);

function formatValue(value: unknown): string {
  if (value === null) return '—';
  if (typeof value === 'object') return JSON.stringify(value);

  return String(value);
}

// A filter keeps the sort asked for last (`requestedSort`, the default of
// `loadRevisions`), so neither watch hands it anything.
watch([entityFilter, actionFilter], () => loadRevisions());

watch([fromFilter, toFilter], () => {
  clearTimeout(dateFilterTimer);
  dateFilterTimer = setTimeout(() => void loadRevisions(), DATE_FILTER_DELAY_MS);
});

onBeforeUnmount(() => clearTimeout(dateFilterTimer));

onMounted(async () => {
  await loadRevisions();
  await loadPublications();
});

useCrumbDetail(() => (selectedId.value === null ? null : `版 #${selectedId.value}`));
</script>

<template>
  <div class="main" :class="{ detail: selectedId !== null }">
    <div class="pane">
      <div class="toolbar">
        <h2>版の履歴</h2>
        <select v-model="entityFilter" aria-label="entity">
          <option value="">すべての entity</option>
          <option v-for="e in ENTITIES" :key="e" :value="e">{{ entityLabel(e) }}</option>
        </select>
        <select v-model="actionFilter" aria-label="action">
          <option value="">すべての action</option>
          <option v-for="a in ACTIONS" :key="a" :value="a">{{ actionLabel(a) }}</option>
        </select>
        <span class="date-range">
          <DateField v-model="fromFilter" class="btn" aria-label="開始日" />
          <span aria-hidden="true">〜</span>
          <DateField v-model="toFilter" class="btn" aria-label="終了日" />
        </span>
        <span class="grow"></span>
        <span class="sub num">{{ revisions.length }} 件</span>
      </div>
      <div class="scroller">
        <div v-if="loadError" class="empty-note">
          <b>読み込みに失敗しました</b>
          <div class="sub">{{ loadError }}</div>
        </div>
        <table class="grid">
          <thead>
            <tr>
              <SortHeader column="createdAt" :current="revisionSort" @sort="sortRevisionsBy">日時 (JST)</SortHeader>
              <SortHeader column="entity" :current="revisionSort" @sort="sortRevisionsBy">entity</SortHeader>
              <SortHeader column="entityKey" :current="revisionSort" @sort="sortRevisionsBy">entity_key</SortHeader>
              <SortHeader column="action" :current="revisionSort" @sort="sortRevisionsBy">action</SortHeader>
              <SortHeader column="createdVia" :current="revisionSort" @sort="sortRevisionsBy">経路</SortHeader>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in revisions"
              :key="r.revisionId"
              :aria-selected="r.revisionId === selectedId"
              @click="selectRevision(r.revisionId)"
            >
              <td class="num">{{ jstClock(r.createdAt) }}</td>
              <td>
                <span class="sub">{{ entityLabel(r.entity) }}</span>
              </td>
              <td>
                <span class="clip">{{ r.entityKey }}</span>
              </td>
              <td>
                <span class="sub">{{ actionLabel(r.action) }}</span>
              </td>
              <td>
                <span class="sub">{{ r.createdVia }}</span>
              </td>
            </tr>
          </tbody>
        </table>

        <div class="toolbar later">
          <h2>公開の記録</h2>
          <span class="grow"></span>
          <span v-if="!publicationsLoadError" class="sub num">{{ publications.length }} 件</span>
        </div>
        <div v-if="publicationsLoadError" class="panel flag">
          <h4>公開の記録の読み込みに失敗しました</h4>
          <div class="hint">{{ publicationsLoadError }}</div>
          <button class="btn" type="button" @click="loadPublications">再読み込み</button>
        </div>
        <table v-else class="grid">
          <thead>
            <tr>
              <SortHeader column="publishedAt" :current="publicationSort" @sort="sortPublicationsBy">
                公開日時 (JST)
              </SortHeader>
              <SortHeader column="target" :current="publicationSort" @sort="sortPublicationsBy">対象</SortHeader>
              <SortHeader column="objectKey" :current="publicationSort" @sort="sortPublicationsBy"
                >object_key</SortHeader
              >
              <SortHeader column="size" :current="publicationSort" @sort="sortPublicationsBy">サイズ</SortHeader>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in sortedPublications" :key="p.publicationId">
              <td class="num">{{ jstClock(p.publishedAt) }}</td>
              <td>
                <span class="sub">{{ targetLabel(p.target) }}</span>
              </td>
              <td>
                <span class="clip">{{ p.objectKey }}</span>
              </td>
              <td class="num sub">{{ formatBytes(p.byteLength) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="selectedId !== null" class="inspector">
      <SplitHandle />
      <div class="inspector-head">
        <div>
          <h3>版 #{{ selectedId }}</h3>
        </div>
      </div>

      <div class="inspector-body">
        <div v-if="detailError" class="panel flag">
          <h4>読み込みに失敗しました</h4>
          <div class="hint">{{ detailError }}</div>
        </div>

        <template v-else-if="detail">
          <div class="panel">
            <h4>版の情報</h4>
            <dl class="kv">
              <dt>日時</dt>
              <dd class="num">{{ jstClock(detail.createdAt) }}</dd>
              <dt>entity</dt>
              <dd>{{ entityLabel(detail.entity) }}</dd>
              <dt>entity_key</dt>
              <dd>{{ detail.entityKey }}</dd>
              <dt>action</dt>
              <dd>{{ actionLabel(detail.action) }}</dd>
              <dt>経路</dt>
              <dd>{{ detail.createdVia }}</dd>
            </dl>
          </div>

          <div class="panel">
            <h4>内容</h4>
            <div v-if="bodyEntries.length === 0" class="sub">
              {{
                detail.action === 'withdraw' || detail.action === 'delete' ? '（この版には値がありません）' : '空です'
              }}
            </div>
            <dl v-else class="kv">
              <template v-for="[key, value] in bodyEntries" :key="key">
                <dt>{{ key }}</dt>
                <dd>{{ formatValue(value) }}</dd>
              </template>
            </dl>
          </div>
        </template>
      </div>

      <div class="inspector-foot">
        <button class="btn back quiet" type="button" @click="selectedId = null">← 一覧</button>
      </div>
    </div>
  </div>
</template>
