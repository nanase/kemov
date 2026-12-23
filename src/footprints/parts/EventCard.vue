<script setup lang="ts">
import { computed } from 'vue';

import { memberColor } from '@/lib/memberColor';
import { relayVideoThumbnailURL } from '@/lib/relay';
import { escapeHtml, highlightRanges, type SearchTerm } from '@/lib/search';
import MemberAvatar from '@/parts/MemberAvatar.vue';
import ThumbnailImage from '@/parts/ThumbnailImage.vue';

import { formatDate, formatLength } from '../draw';
import { KIND_LABELS, VIDEO_LABELS, type EventItem } from '../model';
import type { Channel } from '@/type/api';

/**
 * One thing that happened.
 *
 * The five kinds that changed who けもV is or how somebody looks are drawn
 * large, with the picture as a print beside the words (#140); everything else
 * is the same card at a smaller size. Neither of them is dimmed for being old
 * or for being unconfirmed - what is uncertain is said in words.
 */
const {
  item,
  members,
  dark,
  terms = [],
} = defineProps<{
  item: EventItem;
  /** The members this involved, in the order the API sends them. */
  members: readonly Channel[];
  dark: boolean;
  /** The words being searched for, marked where they appear. None marks nothing. */
  terms?: readonly SearchTerm[];
}>();

const emit = defineEmits<{ open: [key: string] }>();

/** Text as HTML, escaped, with what the search matched marked. */
function marked(text: string): string {
  return highlightRanges(text, terms, escapeHtml);
}

const event = computed(() => item.event);
const kindLabel = computed(() => KIND_LABELS[event.value.kind]);
const period = computed(() => (item.endAt === null ? null : `${formatDate(item.at)} 〜 ${formatDate(item.endAt)}`));
const caption = computed(() => {
  if (item.row === null) return kindLabel.value;

  const length =
    item.row.actualEndTime === null || item.row.actualStartTime === null
      ? null
      : (new Date(item.row.actualEndTime).getTime() - new Date(item.row.actualStartTime).getTime()) / 1000;
  const kind = item.row.type === null ? '配信' : VIDEO_LABELS[item.row.type];

  return length === null ? kind : `${kind} ・ ${formatLength(length)}`;
});
const thumbnail = computed(() =>
  event.value.videoId === null ? null : relayVideoThumbnailURL(event.value.videoId, 'mq'),
);

/**
 * The board the picture is pinned to, in the colours of whoever it is about.
 *
 * One band each, in the order the members come and all as wide as each other:
 * the colours say who, and nothing about how much.
 */
const board = computed(() => {
  const bands = members.map((member) => `color-mix(in srgb, ${memberColor(member.color.key, dark)} 26%, #fff)`);

  if (bands.length === 0) return '#dff0eb';
  if (bands.length === 1) return bands[0]!;

  const share = 100 / bands.length;
  const stops = bands.map((band, at) => `${band} ${(at * share).toFixed(2)}% ${((at + 1) * share).toFixed(2)}%`);

  return `linear-gradient(105deg, ${stops.join(', ')})`;
});
</script>

<template>
  <article class="card" :class="{ large: event.emphasized, future: item.future, dark }">
    <div v-if="event.emphasized" class="mount" :style="{ '--board': board }">
      <button type="button" class="print" @click="emit('open', item.key)">
        <span class="shot">
          <ThumbnailImage v-if="thumbnail" :src="thumbnail" loading="lazy" decoding="async" />
          <span v-else class="stand-in">
            <span class="faces">
              <MemberAvatar
                v-for="member in members"
                :key="member.channelId"
                :src="member.thumbnailUrl"
                :name="member.name"
                :color="member.color.key"
                :size="members.length > 6 ? 40 : members.length > 2 ? 58 : 84"
                :dark
              />
              <span v-if="members.length === 0" class="all" aria-hidden="true">V</span>
            </span>
            <span class="kind-on-print">{{ kindLabel }}</span>
          </span>
        </span>
        <span class="print-caption fp-n">
          <span>{{ event.datePrecision === 'day' ? formatDate(item.at) : event.startDate }}</span>
          <span>{{ caption }}</span>
        </span>
      </button>
    </div>

    <div class="body">
      <div class="tags">
        <span class="fp-tag">{{ kindLabel }}</span>
        <span v-if="item.future" class="fp-tag is-future">予定</span>
        <span v-if="event.sourcePending" class="fp-tag is-pending">出典の確認待ち</span>
        <span v-if="event.place" class="place">
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
            <path
              d="M5 11.5S1 7.3 1 4.6a4 4 0 0 1 8 0C9 7.3 5 11.5 5 11.5Z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
            />
            <circle cx="5" cy="4.6" r="1.4" fill="currentColor" />
          </svg>
          <span>{{ event.place }}</span>
        </span>
      </div>

      <button type="button" class="title" @click="emit('open', item.key)" v-html="marked(event.title)"></button>

      <p v-if="period" class="period fp-n">
        <span>{{ period }}</span>
        <b>{{ item.days }} 日間</b>
      </p>

      <div class="members">
        <span v-if="members.length === 0" class="member">
          <span class="all small" aria-hidden="true">V</span>
          けもV 全体
        </span>
        <span v-for="member in members" v-else :key="member.channelId" class="member">
          <MemberAvatar
            :src="member.thumbnailUrl"
            :name="member.name"
            :color="member.color.key"
            :size="event.emphasized ? 28 : 22"
            :dark
          />
          {{ member.name }}
        </span>
      </div>

      <p v-if="event.supplement" class="supplement" v-html="marked(event.supplement)"></p>
    </div>

    <button
      v-if="!event.emphasized && thumbnail"
      type="button"
      class="side-shot"
      :aria-label="`${event.title}を開く`"
      @click="emit('open', item.key)"
    >
      <ThumbnailImage :src="thumbnail" loading="lazy" decoding="async" />
    </button>
  </article>
</template>

<style scoped>
.card {
  display: grid;
  position: relative;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px 16px;
  min-width: 0;
  padding: 12px 16px 14px;
  border-radius: var(--k-radius);
  background: var(--k-surface);
  box-shadow: var(--k-lift);
}

/* What is still to come sits on the sunken ground, as the road ahead does. */
.card.future {
  background: var(--k-sunken);
}

.card.large {
  grid-template-columns: min(432px, 48%) minmax(0, 1fr);
  gap: 0 26px;
  padding: 0 22px 0 0;
  overflow: hidden;
}

.mount {
  position: relative;
  min-width: 0;
}

/* A layer of its own, so that the dark takes the board down and leaves the
   print on it alone. */
.mount::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--board);
}

.dark .mount::before {
  filter: brightness(0.42) saturate(1.3);
}

.card.large .body {
  padding: 20px 0;
}

.body {
  min-width: 0;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
  min-width: 0;
  color: var(--k-text-2);
  font-size: 11.5px;
  line-height: 1.5;
}

.place {
  display: inline-flex;
  gap: 3px;
  align-items: flex-start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.place svg {
  flex: none;
  margin-top: 3px;
}

.title {
  display: block;
  margin: 4px 0 2px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--k-text);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.45;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.card.large .title {
  margin: 8px 0 6px;
  font-size: 22px;
  line-height: 1.4;
}

.title:hover {
  text-decoration: underline;
  text-decoration-color: var(--k-line-2);
  text-underline-offset: 3px;
}

.period {
  display: flex;
  flex-wrap: wrap;
  gap: 0 8px;
  align-items: baseline;
  margin: 0;
  color: var(--k-text-2);
  font-size: 12px;
}

.period b {
  color: var(--k-accent);
  font-weight: 600;
}

.members {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-top: 6px;
}

.member {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  color: var(--k-text-2);
  font-size: 12px;
  white-space: nowrap;
}

.card.large .member {
  font-size: 12.5px;
}

/* けもV as a whole, which is what an event with nobody named belongs to. */
.all {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 2px solid var(--k-text-3);
  border-radius: 50%;
  background: var(--k-surface);
  color: var(--k-text-2);
  font-size: 12px;
  font-style: normal;
  font-weight: 700;
}

.all.small {
  width: 22px;
  height: 22px;
  font-size: 10px;
}

.supplement {
  margin: 6px 0 0;
  color: var(--k-text-2);
  font-size: 12.5px;
  line-height: 1.65;
  overflow-wrap: anywhere;
  text-wrap: pretty;
}

.card.large .supplement {
  font-size: 13px;
}

/* The picture of a day that changed things, pinned like a print. */
.print {
  display: block;
  position: relative;
  align-self: start;
  width: min(372px, 100% - 44px);
  margin: 20px auto;
  padding: 8px 8px 0;
  border: 0;
  border-radius: 4px;
  background: #fff;
  box-shadow:
    0 1px 2px rgb(14 31 28 / 14%),
    0 10px 22px -10px rgb(14 31 28 / 45%);
  text-align: left;
  transform: rotate(-1.8deg);
  transition: transform 0.15s ease;
  cursor: pointer;
}

.dark .print {
  background: #e9ecec;
}

.print:hover {
  transform: rotate(0) translateY(-2px);
}

.shot,
.side-shot img,
.side-shot .thumb-fallback {
  display: block;
  position: relative;
  width: 100%;
  border-radius: 2px;
  background: var(--k-track);
  aspect-ratio: 16 / 9;
  object-fit: cover;
  overflow: hidden;
}

/* The picture alone: a member's face in `.stand-in` is an image too, and its
   own stand-in has that class as well. */
.shot > img,
.shot .thumb-fallback {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.shot .thumb-fallback {
  border-radius: inherit;
}

.shot > .stand-in {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  background: #f2f7f5;
}

.faces {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  justify-content: center;
}

.faces :deep(.avatar) {
  box-shadow: 0 0 0 3px #fff;
}

/* The print is paper, which stays pale in the dark, so what is written on it
   is ink in either theme. */
.kind-on-print {
  color: #0e1f1c;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.print-caption {
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  overflow: hidden;
  color: #4d615c;
  font-size: 11px;
  white-space: nowrap;
}

.print-caption span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.side-shot {
  grid-row: 1 / span 2;
  grid-column: 2;
  align-self: start;
  width: 168px;
  margin-top: 2px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.side-shot img,
.side-shot .thumb-fallback {
  border: 1px solid var(--k-line);
  border-radius: 10px;
}

/* The board above the words, where the two do not fit side by side. */
@container (max-width: 760px) {
  .card.large {
    display: block;
    padding: 0;
  }

  .mount {
    padding: 18px 0;
  }

  .print {
    width: min(372px, 100% - 36px);
    margin-block: 0;
  }

  .card.large .body {
    padding: 14px 16px 16px;
  }
}

@container (max-width: 620px) {
  .card {
    grid-template-columns: minmax(0, 1fr);
    padding: 11px 13px 13px;
  }

  .card.large .title {
    font-size: 17.5px;
  }

  /* Smaller than the size asked for, which is for a print twice as wide. */
  .faces :deep(.avatar) {
    width: min(64px, var(--avatar-size));
    height: min(64px, var(--avatar-size));
  }

  .kind-on-print {
    font-size: 15px;
  }

  .title {
    font-size: 14.5px;
  }

  .side-shot {
    grid-row: auto;
    grid-column: auto;
    width: min(100%, 200px);
    margin-top: 6px;
  }
}

/* A phone: the date and the length stay whole on the one line under the picture. */
@container (max-width: 350px) {
  .print {
    width: calc(100% - 24px);
  }

  .print-caption {
    gap: 4px;
    font-size: 9.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .print {
    transition: none;
  }
}
</style>
