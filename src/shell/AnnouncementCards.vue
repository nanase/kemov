<script lang="ts">
import type { Announcement } from '@/lib/announcements';

/** An announcement and the member it is of. */
export interface AnnouncementCard {
  announcement: Announcement;
  name: string;
  avatar: string | null;
  /** The member's own colour, as `#rrggbb`. */
  color: string | null;
}
</script>

<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { relayVideoThumbnailURL } from '@/lib/relay';
import { getWatchURL } from '@/lib/youtube';
import MemberAvatar from '@/parts/MemberAvatar.vue';
import ThumbnailImage from '@/parts/ThumbnailImage.vue';

import { useDragScroll } from './useDragScroll';

/**
 * What is on air and what starts later today, over the pictures at the top.
 *
 * A busy day sends the row sideways rather than down a line at a time: the
 * page underneath would otherwise move further down the more there is to
 * watch.
 */
const {
  cards,
  dark,
  selectable = false,
} = defineProps<{
  cards: readonly AnnouncementCard[];
  dark: boolean;
  /** Pressing a card reports the member. Without it a card is a link to the stream. */
  selectable?: boolean;
}>();

const emit = defineEmits<{ select: [channelId: string] }>();

const row = useTemplateRef<HTMLElement>('row');
// The same drag the navigation band uses, and its two edge flags say whether
// the row continues past either end - which is what the arrows are for.
const { dragging, fadeLeft, fadeRight } = useDragScroll(row);

function roll(direction: number) {
  const element = row.value;

  if (element === null) return;

  element.scrollBy({ left: direction * Math.max(200, element.clientWidth * 0.8) });
}

function stateText({ kind, time }: Announcement): string {
  if (kind === 'live') return 'LIVE';

  return kind === 'soon' ? 'まもなく開始' : `${time} 開始予定`;
}
</script>

<template>
  <div class="announcements">
    <ul ref="row" class="row" :class="{ dragging }">
      <li v-for="{ announcement, name, avatar, color } in cards" :key="announcement.videoId">
        <component
          :is="selectable ? 'button' : 'a'"
          class="card"
          :data-kind="announcement.kind"
          v-bind="
            selectable
              ? { type: 'button' }
              : { href: `https:${getWatchURL(announcement.videoId)}`, target: '_blank', rel: 'noopener' }
          "
          @click="selectable && emit('select', announcement.channelId)"
        >
          <span class="shot">
            <ThumbnailImage :src="relayVideoThumbnailURL(announcement.videoId, 'mq')" decoding="async" />
            <span class="state">{{ stateText(announcement) }}</span>
          </span>
          <span class="about">
            <span class="who">
              <MemberAvatar :src="avatar" :name :color :size="26" :dark />
              <span class="name">{{ name }}</span>
            </span>
            <span class="title">{{ announcement.title }}</span>
          </span>
        </component>
      </li>
    </ul>
    <button v-if="fadeLeft" type="button" class="roll left" aria-label="前の配信へ送る" @click="roll(-1)">←</button>
    <button v-if="fadeRight" type="button" class="roll right" aria-label="次の配信へ送る" @click="roll(1)">→</button>
  </div>
</template>

<style scoped>
.announcements {
  position: relative;
  min-width: 0;
}

/* The row's own room holds the ring and the shadow, which its scrolling
   would cut off at the edge of the cards. */
.row {
  display: flex;
  gap: 12px;
  margin: -6px calc(var(--shell-pad-x) * -1) -12px;
  padding: 6px var(--shell-pad-x) 12px;
  overflow: auto hidden;
  list-style: none;
  scrollbar-width: none;
  scroll-padding: 0 var(--shell-pad-x);
  scroll-snap-type: x proximity;
  user-select: none;
}

.row::-webkit-scrollbar {
  display: none;
}

.row.dragging {
  cursor: grabbing;
  scroll-snap-type: none;
}

.row > li {
  flex: 0 0 min(410px, 86%);
  min-width: 0;
  scroll-snap-align: start;
}

.card {
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  width: 100%;
  height: var(--shell-hero);
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: var(--k-radius);
  box-shadow: var(--k-lift);
  background: var(--k-surface);
  color: inherit;
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  -webkit-user-drag: none;
}

.card:hover {
  background: var(--k-surface-2);
}

.card:focus-visible {
  outline: 3px solid #fff;
  outline-offset: 2px;
  border-radius: var(--k-radius);
}

.card[data-kind='live'] {
  box-shadow:
    0 0 0 2.5px var(--k-live),
    var(--k-lift);
}

.shot {
  position: relative;
  min-width: 0;
}

.shot :deep(img:not(.mark)),
.shot :deep(.thumb-fallback) {
  display: block;
  width: 100%;
  height: var(--shell-hero);
  border: 0;
  border-radius: 0;
  object-fit: cover;
}

.state {
  position: absolute;
  top: 8px;
  left: 8px;
  padding: 1px 9px;
  border-radius: 999px;
  background: rgb(6 40 34 / 88%);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  white-space: nowrap;
}

.card[data-kind='live'] .state {
  background: #c02b33;
}

.card[data-kind='soon'] .state {
  background: #fff;
  color: #0c6a5d;
}

.about {
  min-width: 0;
  padding: 10px 14px;
}

.who {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 4px;
}

.name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: var(--k-text-2);
  font-size: 12.5px;
  line-height: 1.45;
}

.roll {
  display: grid;
  position: absolute;
  top: 50%;
  z-index: 2;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  box-shadow: var(--k-lift);
  background: var(--k-surface);
  color: var(--k-text-2);
  font: inherit;
  font-size: 13px;
  line-height: 1;
  transform: translateY(-50%);
  cursor: pointer;
}

.roll:hover {
  color: var(--k-accent);
}

.roll.left {
  left: -10px;
}

.roll.right {
  right: -10px;
}

@container (max-width: 720px) {
  .card {
    grid-template-columns: 150px minmax(0, 1fr);
  }

  .about {
    padding: 10px 12px;
  }

  .roll.left {
    left: 0;
  }

  .roll.right {
    right: 0;
  }
}

/* A phone, where the picture gives up its sides to the name and the title. */
@container (max-width: 350px) {
  .card {
    grid-template-columns: 118px minmax(0, 1fr);
  }
}

@container (max-width: 280px) {
  .row > li {
    flex-basis: 240px;
  }

  .card {
    grid-template-columns: 112px minmax(0, 1fr);
  }

  .about {
    padding: 8px 10px;
  }
}
</style>
