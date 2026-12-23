<script setup lang="ts">
import { computed, useId, useTemplateRef } from 'vue';

import type { MonthEstimate } from '@/lib/milestones';
import { runsOf, type CurvePoint } from '@/lib/plot';
import { useElementSize } from '@/lib/useElementSize';

/**
 * One member's subscriber count month by month in the list, estimated from
 * their milestones and drawn as a curve (#225).
 *
 * The scale is this member's own, from zero (#134). A month with a known
 * count has a dot on it, the newest of them a larger one; between two of them
 * the line is only drawn from one to the other. A month with no estimate has no line at all rather than a
 * line at zero.
 */
const { estimates } = defineProps<{
  estimates: readonly (MonthEstimate | null)[];
}>();

const root = useTemplateRef<HTMLElement>('root');
const { width, height } = useElementSize(root);
const gradient = `count-curve-${useId()}`;

const line = (run: readonly CurvePoint[]) => `M${run.map(({ x, y }) => `${x} ${y}`).join('L')}`;

const curve = computed(() => {
  if (width.value === 0 || height.value === 0) return null;

  const foot = height.value - 1;
  const runs = runsOf(
    estimates.map((estimate) => estimate?.count ?? null),
    { left: 0, right: width.value, top: 5, bottom: foot },
  );
  const recorded = estimates.flatMap((estimate) => (estimate === null ? [] : [estimate.recorded]));
  const known = runs.flat().filter((_, index) => recorded[index]);

  return {
    // One month alone is a dot and no line.
    lines: runs
      .filter((run) => run.length > 1)
      .map((run) => ({ line: line(run), area: `${line(run)}V${foot}H${run[0]!.x}Z` })),
    dots: known.slice(0, -1),
    last: known.at(-1),
  };
});
</script>

<template>
  <span ref="root" class="count-curve" aria-hidden="true">
    <svg v-if="curve" :width :height :viewBox="`0 0 ${width} ${height}`">
      <defs>
        <linearGradient :id="gradient" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-opacity="0.5" />
          <stop offset="1" stop-opacity="0.06" />
        </linearGradient>
      </defs>
      <template v-for="part in curve.lines" :key="part.line">
        <path :d="part.area" :fill="`url(#${gradient})`" />
        <path class="line" :d="part.line" />
      </template>
      <line class="base" x1="0" :x2="width" :y1="height - 0.5" :y2="height - 0.5" />
      <circle v-for="dot in curve.dots" :key="dot.x" class="dot" :cx="dot.x" :cy="dot.y" r="2.4" />
      <circle v-if="curve.last" class="dot last" :cx="curve.last.x" :cy="curve.last.y" r="3.6" />
    </svg>
  </span>
</template>

<style scoped>
.count-curve {
  --curve: var(--member-color, var(--k-accent));

  display: block;
  position: relative;
  height: 34px;
}

svg {
  display: block;
  position: absolute;
  inset: 0;
  overflow: visible;
}

stop {
  stop-color: var(--curve);
}

.line {
  fill: none;
  stroke: var(--curve);
  stroke-width: 1.8px;
  stroke-linejoin: round;
}

.base {
  stroke: var(--k-line-2);
}

.dot {
  fill: var(--curve);
  stroke: var(--k-surface);
  stroke-width: 1.1px;
}

.dot.last {
  stroke-width: 1.6px;
}
</style>
