<script setup lang="ts">
import { useTemplateRef, watch } from 'vue';

import { memberColor } from '@/lib/memberColor';
import { useDragScroll } from '@/shell/useDragScroll';
import type { Channel } from '@/type/api';

import MemberAvatar from './MemberAvatar.vue';

/**
 * The members to choose from, a face and a name each, in the order the API
 * sends them.
 *
 * Names only: a figure under each would be every member compared in one
 * control, which is what #136 rules out. What is chosen is a ring and the
 * weight of the name, and the ones that are not are drawn at full strength
 * like it (#140).
 */
const {
  channels,
  selected,
  dark,
  everyone = false,
} = defineProps<{
  channels: readonly Channel[];
  /** The ids chosen. With `everyone`, none of them is everybody. */
  selected: ReadonlySet<string>;
  dark: boolean;
  /** Puts a choice for everybody before the members. */
  everyone?: boolean;
}>();

/** The member pressed, or null for everybody. */
const emit = defineEmits<{ pick: [channelId: string | null] }>();

const row = useTemplateRef<HTMLElement>('row');
const { dragging, fadeLeft, fadeRight, revealItem } = useDragScroll(row);

// A member can be chosen from outside the row as well - by going back to a
// page read before - and be out of sight in it. One taken away moves nothing:
// the reader is looking at the one they pressed.
watch(
  () => selected,
  (now, before) => {
    const at = channels.findIndex(({ channelId }) => now.has(channelId) && !before.has(channelId));
    const button = at === -1 ? undefined : row.value?.querySelectorAll('[data-member]')[at];

    if (button) revealItem(button);
  },
  { flush: 'post' },
);
</script>

<template>
  <div
    ref="row"
    class="member-strip"
    :class="{ dragging, 'fade-left': fadeLeft, 'fade-right': fadeRight }"
    role="group"
    aria-label="メンバー"
  >
    <button v-if="everyone" type="button" :aria-pressed="selected.size === 0" @click="emit('pick', null)">
      <span class="face all" aria-hidden="true">V</span>
      <span class="name">みんな</span>
    </button>
    <button
      v-for="channel in channels"
      :key="channel.channelId"
      type="button"
      data-member
      :aria-pressed="selected.has(channel.channelId)"
      :style="{ '--ring': memberColor(channel.color.key, dark) }"
      @click="emit('pick', channel.channelId)"
    >
      <span class="face">
        <MemberAvatar :src="channel.thumbnailUrl" :name="channel.name" :color="channel.color.key" :size="46" :dark />
      </span>
      <span class="name">{{ channel.name }}</span>
    </button>
  </div>
</template>

<style scoped>
.member-strip {
  /* Only the edges the row continues past fade out. */
  --fade-left: 0px;
  --fade-right: 0px;

  display: flex;
  min-width: 0;

  /* Room for the ring, which the scrolling would cut off. */
  padding: 6px 2px 2px;
  overflow: auto hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  user-select: none;
  mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 var(--fade-left),
    #000 calc(100% - var(--fade-right)),
    transparent 100%
  );
}

.member-strip::-webkit-scrollbar {
  display: none;
}

.fade-left {
  --fade-left: 28px;
}

.fade-right {
  --fade-right: 28px;
}

.dragging,
.dragging button {
  cursor: grabbing;
}

button {
  display: flex;
  flex: 1 0 72px;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 1px 2px;
  border: 0;
  background: none;
  color: var(--k-text-2);
  font: inherit;
  font-size: 10.5px;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
}

.face {
  display: block;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  box-shadow:
    0 0 0 2px var(--k-surface),
    0 0 0 3px var(--k-line-2);
  transition: box-shadow 0.15s ease;
}

.all {
  display: grid;
  place-items: center;
  background: var(--k-pill);
  color: var(--k-text-2);
  font-size: 13px;
  font-weight: 700;
}

.name {
  width: 100%;
  letter-spacing: -0.04em;
  overflow-wrap: anywhere;
}

button:hover .face {
  box-shadow:
    0 0 0 2px var(--k-surface),
    0 0 0 4px var(--ring, var(--k-accent));
}

button[aria-pressed='true'] {
  color: var(--k-text);
  font-weight: 700;
}

button[aria-pressed='true'] .face {
  box-shadow:
    0 0 0 2px var(--k-surface),
    0 0 0 5px var(--ring, var(--k-accent));
}

button:focus-visible {
  outline-offset: -2px;
}

@container (max-width: 720px) {
  button {
    flex-basis: 76px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .face {
    transition: none;
  }
}
</style>
