<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';

import ChartNote from '@/parts/ChartNote.vue';
import { useElementSize } from '@/lib/useElementSize';

import type { Distribution } from '../model';
import VideoThumb from './VideoThumb.vue';

/** The one video at an end of the distribution, named under the bars. */
export interface EdgeEntry {
  kind: string;
  videoId: string;
  title: string;
  published: string;
  value: string;
}

/**
 * How one measure is spread across this member's streams.
 *
 * Every scale is this member's own (#136), so two of these panels side by side
 * say nothing about each other. The darker bar is the class the middle stream falls in, which is what turns
 * a shape into a reading: a long tail to the right means most streams are
 * shorter than the widest bar suggests.
 */
const { title, note, distribution, axis, entries, classLabel } = defineProps<{
  title: string;
  /** How wide one class is, written for the heading. */
  note: string;
  distribution: Distribution | null;
  /** Three marks under the bars: the start, the middle and the open end. */
  axis: readonly string[];
  entries: readonly EdgeEntry[];
  classLabel: (index: number) => string;
}>();

const chart = useTemplateRef<HTMLElement>('chart');
const { width } = useElementSize(chart);
const pointed = ref<number | null>(null);

const bars = computed(() => {
  if (distribution === null) return [];

  const peak = Math.max(1, ...distribution.bins);
  const first = distribution.bins.indexOf(peak);

  return distribution.bins.map((count, index) => ({
    index,
    count,
    height: (count / peak) * 100,
    middle: index === distribution.medianBin,
    /** The largest class has its count over it: the first of them where several are. */
    peak: index === first,
    name: classLabel(index),
    label: `${classLabel(index)} ${count} 本`,
  }));
});

/** How tall the bars are at most, and what is kept over them for the figure. */
const TALL = 92;
const HEAD = 18;

const pointedNote = computed(() => {
  const bar = pointed.value === null ? undefined : bars.value[pointed.value];

  if (bar === undefined) return null;

  return {
    x: (width.value * (bar.index + 0.5)) / bars.value.length,
    y: Math.max(44, HEAD + TALL * (1 - bar.height / 100)),
    lead: bar.name,
    value: `${bar.count} 本`,
  };
});

/** A finger that was lifted leaves the note where it was, to be read. */
function onLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch') pointed.value = null;
}

watch(
  () => distribution,
  () => {
    pointed.value = null;
  },
);
</script>

<template>
  <div class="mv-panel">
    <div class="mv-head">
      <b>{{ title }}</b>
      <span class="mv-grow"></span>
      <span v-if="distribution">{{ note }}</span>
    </div>
    <p v-if="distribution === null" class="mv-empty">この期間の記録がありません</p>
    <div v-else class="mv-body">
      <div
        ref="chart"
        class="bars"
        :style="{ '--tall': `${TALL}px`, '--head': `${HEAD}px` }"
        aria-hidden="true"
        @pointerleave="onLeave"
        @pointercancel="pointed = null"
      >
        <span
          v-for="bar in bars"
          :key="bar.index"
          :class="{ middle: bar.middle, pointed: bar.index === pointed }"
          @pointerenter="pointed = bar.index"
        >
          <b v-if="bar.peak && bar.index !== pointed" class="mv-n">{{ bar.count }}</b>
          <i v-if="bar.count > 0" :style="{ height: `${bar.height.toFixed(1)}%`, '--order': bar.index }"></i>
        </span>
        <ChartNote
          v-if="pointedNote"
          :x="pointedNote.x"
          :y="pointedNote.y"
          :width
          :lead="pointedNote.lead"
          :value="pointedNote.value"
        />
      </div>

      <!-- The same bars in words. The note needs a pointer to appear at all, so
           on its own it leaves the distribution unreadable to anybody who
           cannot point (#136). -->
      <ul class="reader-only">
        <li v-for="bar in bars" :key="bar.index">{{ bar.label }}</li>
      </ul>
      <div class="axis mv-n">
        <span v-for="mark in axis" :key="mark">{{ mark }}</span>
      </div>
      <div v-for="entry in entries" :key="entry.kind" class="edge">
        <VideoThumb :video-id="entry.videoId" :width="72" :height="41" />
        <span class="about">
          <span class="kind">{{ entry.kind }}</span>
          <span class="title" :title="entry.title">{{ entry.title }}</span>
          <span class="meta mv-n"
            >{{ entry.published }} ・ <b>{{ entry.value }}</b></span
          >
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bars {
  display: flex;
  position: relative;
  align-items: stretch;
  height: calc(var(--tall) + var(--head));
  border-bottom: 1px solid var(--k-line-2);
  touch-action: pan-y;
}

.bars span:not(.chart-note) {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  min-width: 0;
  padding: var(--head) 2px 0;
  border-radius: 6px 6px 0 0;
}

.bars span.pointed {
  background: color-mix(in srgb, var(--chart-top) 12%, transparent);
}

.bars i {
  display: block;
  flex: none;
  width: 100%;
  min-height: 1px;
  border-radius: 5px 5px 0 0;
  background: linear-gradient(
    color-mix(in srgb, var(--chart-top) 62%, var(--k-surface)),
    color-mix(in srgb, var(--chart-top) 34%, var(--k-surface))
  );
  transform-origin: bottom;
  animation: distribution-grow 0.6s cubic-bezier(0.2, 0.8, 0.3, 1) calc(var(--order) * 25ms) backwards;
}

.bars span > b {
  height: 0;
  font-size: 12px;
  line-height: 1;
  transform: translateY(-15px);
  white-space: nowrap;
}

/* The class the middle stream falls in. */
.bars span.middle i {
  background: linear-gradient(var(--chart-top), var(--chart-foot));
}

@keyframes distribution-grow {
  from {
    transform: scaleY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bars i {
    animation: none;
  }
}

/* Read out but never drawn: the bars above say the same thing to everyone who
   can see them, so putting the words on the page would be saying it twice. */
.reader-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  list-style: none;
}

.axis {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  color: var(--k-text-3);
  font-size: 10px;
}

.edge {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
  margin-top: 7px;
  padding-top: 7px;
  border-top: 1px dashed var(--k-line);
}

.about {
  flex: 1 1 auto;
  min-width: 0;
}

.kind {
  display: block;
  color: var(--k-text-3);
  font-size: 10.5px;
  line-height: 1.3;
}

.title {
  display: block;
  overflow: hidden;
  font-size: 11.5px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta {
  display: block;
  color: var(--k-text-3);
  font-size: 10.5px;
  line-height: 1.3;
}

.meta b {
  color: var(--k-text-2);
  font-weight: 600;
}
</style>
