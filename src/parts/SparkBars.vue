<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue';

import { barPath, barsOf } from '@/lib/plot';
import { useElementSize } from '@/lib/useElementSize';

/**
 * One row's month-by-month shape, drawn small.
 *
 * The scale is the row's own, so the chart says how this member's months
 * compare with each other and nothing at all about anybody else's (#134). It
 * stands beside the figure it is the history of, and is left to be looked at:
 * what is read out is the figure.
 */
const { values, span = undefined } = defineProps<{
  values: readonly (number | null)[];
  /** The stretch the figure beside it is of, as shares of the whole width. */
  span?: { from: number; to: number };
}>();

const root = useTemplateRef<HTMLElement>('root');
const { width, height } = useElementSize(root);
const gradient = `spark-bars-${useId()}`;

const bars = computed(() =>
  height.value === 0
    ? []
    : barsOf(values, { left: 0, right: width.value, top: 4, bottom: height.value - 1 }, { widest: 30 }).map((bar) => ({
        index: bar.index,
        path: barPath(bar, 1.6),
      })),
);
</script>

<template>
  <span ref="root" class="spark-bars" aria-hidden="true">
    <svg v-if="width > 0" :width :height :viewBox="`0 0 ${width} ${height}`">
      <defs>
        <linearGradient :id="gradient" x1="0" x2="0" y1="0" :y2="height" gradientUnits="userSpaceOnUse">
          <stop class="top" offset="0" />
          <stop class="foot" offset="1" />
        </linearGradient>
      </defs>
      <rect
        v-if="span"
        class="span"
        :x="span.from * width"
        y="0"
        :width="Math.max(0, span.to - span.from) * width"
        :height="height - 1"
      />
      <path v-for="bar in bars" :key="bar.index" :d="bar.path" :fill="`url(#${gradient})`" />
      <line class="base" x1="0" :x2="width" :y1="height - 0.5" :y2="height - 0.5" />
    </svg>
  </span>
</template>

<style scoped>
.spark-bars {
  display: block;
  position: relative;
  height: 34px;
}

svg {
  display: block;
  position: absolute;
  inset: 0;
}

.top {
  stop-color: var(--chart-top);
}

.foot {
  stop-color: var(--chart-foot);
}

.span {
  fill: var(--chart-top);
  opacity: 0.2;
}

.base {
  stroke: var(--k-line-2);
}
</style>
