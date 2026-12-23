<script lang="ts">
/** One cell of a week: a day from Sunday, and its place in the day. */
export interface WeekCell {
  day: number;
  slot: number;
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';

import { heatShade, heatShades } from '@/lib/chartColor';
import { DAY_NAMES } from '@/lib/timeFormat';
import { useElementSize } from '@/lib/useElementSize';

import ChartNote from './ChartNote.vue';

/**
 * A week as seven bands, one for each day, shaded by how much is in each
 * stretch of it. Over them is the same for every day together, and beside
 * them how much each day holds.
 *
 * What a cell counts is the page's own: the statistics page adds up minutes
 * and the member page counts streams. So are the words, which each of them
 * puts beside this for a reader who cannot see it.
 *
 * The bands are on a canvas rather than elements: at a minute to a cell they
 * are 10,080 of them. What moves with the pointer is laid over it, so that
 * pointing at a cell draws nothing again.
 */
const {
  cells,
  columns,
  slotTotals,
  dayTotals,
  dayLabels = undefined,
  color,
  dark,
  marked,
  note = undefined,
} = defineProps<{
  /** Seven rows of `columns`, one after another. */
  cells: readonly number[];
  columns: number;
  slotTotals: readonly number[];
  dayTotals: readonly number[];
  /** What is written beside each day's bar. */
  dayLabels?: readonly string[];
  /** The member's own colour, or null for the sum of them. */
  color: string | null;
  dark: boolean;
  /** The cell with the frame round it. */
  marked: WeekCell | null;
  /** What the note at the framed cell says. */
  note?: { lead: string; value: string } | null;
}>();

const emit = defineEmits<{ point: [cell: WeekCell | null] }>();

const HILL = 46;
const HILL_GAP = 8;
const BAND = 26;
const BAND_GAP = 5;
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

const canvas = useTemplateRef<HTMLCanvasElement>('canvas');
const plot = useTemplateRef<HTMLElement>('plot');
const { width } = useElementSize(plot);
const shades = computed(() => heatShades(color, dark));
const slotWidth = computed(() => width.value / Math.max(1, columns));
const ratio = ref(1);

/** The whole day's shape: a step for each slot, against the busiest of them. */
const hill = computed(() => {
  const top = Math.max(0, ...slotTotals);

  if (top === 0 || width.value === 0) return '';

  const steps = slotTotals.map((value, slot) => {
    const y = (HILL - (value / top) * (HILL - 2)).toFixed(1);

    return `L${(slot * slotWidth.value).toFixed(2)} ${y}H${((slot + 1) * slotWidth.value).toFixed(2)}`;
  });

  return `M0 ${HILL}${steps.join('')}V${HILL}Z`;
});

const days = computed(() => {
  const top = Math.max(0, ...dayTotals);

  return DAY_NAMES.map((name, day) => {
    const total = dayTotals[day] ?? 0;

    return {
      name,
      weekend: day === 0 || day === 6,
      share: top === 0 ? 0 : total / top,
      most: total === top && total > 0,
      label: dayLabels?.[day],
    };
  });
});

const frame = computed(() =>
  marked === null || width.value === 0
    ? null
    : {
        x: marked.slot * slotWidth.value,
        y: marked.day * (BAND + BAND_GAP),
        width: Math.max(4, slotWidth.value),
      },
);

function draw() {
  const element = canvas.value;
  const context = element?.getContext('2d');

  if (element == null || context == null || width.value === 0) return;

  // As many pixels as the screen has for it, the reader's own text size
  // (@/shell/textSize.ts) taken in.
  const bounds = element.getBoundingClientRect();
  const wide = Math.max(1, Math.round(bounds.width * ratio.value));
  const tall = Math.max(1, Math.round(bounds.height * ratio.value));
  const peak = Math.max(0, ...cells);
  const unit = tall / (7 * BAND + 6 * BAND_GAP);

  element.width = wide;
  element.height = tall;

  for (let day = 0; day < 7; day += 1) {
    const y = Math.round(day * (BAND + BAND_GAP) * unit);
    const height = Math.round(BAND * unit);

    context.save();
    context.beginPath();
    context.roundRect(0, y, wide, height, 8 * unit);
    context.clip();
    context.fillStyle = shades.value[0]!;
    context.fillRect(0, y, wide, height);

    // A pixel at a time where cells are finer than that, each taking the
    // busiest it covers: the average would wash out what is there for a few
    // minutes and no more.
    const steps = Math.min(columns, wide);

    for (let step = 0; step < steps; step += 1) {
      const from = Math.floor((step / steps) * columns);
      const to = Math.max(from + 1, Math.floor(((step + 1) / steps) * columns));
      let most = 0;

      for (let slot = from; slot < to; slot += 1) most = Math.max(most, cells[day * columns + slot] ?? 0);

      if (most === 0) continue;

      const x = Math.round((step / steps) * wide);

      context.fillStyle = shades.value[heatShade(most, peak)]!;
      context.fillRect(x, y, Math.round(((step + 1) / steps) * wide) - x, height);
    }

    context.fillStyle = dark ? 'rgb(0 0 0 / 35%)' : 'rgb(255 255 255 / 50%)';

    for (const hour of HOURS.slice(1)) {
      context.fillRect(Math.round((hour / 24) * wide), y, Math.max(1, Math.round(unit)), height);
    }

    context.restore();
  }
}

function onPointer(event: PointerEvent) {
  const bounds = canvas.value?.getBoundingClientRect();

  if (bounds === undefined || bounds.width === 0) return;

  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;

  if (x < 0 || x >= 1 || y < 0 || y >= 1) return;

  const day = Math.min(6, Math.floor((y * (7 * BAND + 6 * BAND_GAP)) / (BAND + BAND_GAP)));
  const slot = Math.min(columns - 1, Math.floor(x * columns));

  if (marked?.day === day && marked.slot === slot && note != null) return;

  emit('point', { day, slot });
}

/** A finger that was lifted leaves the note where it was, to be read. */
function onLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch') emit('point', null);
}

function onResolution() {
  ratio.value = Math.min(3, window.devicePixelRatio || 1);
}

watch([() => cells, () => columns, shades, width, ratio], draw, { flush: 'post' });

onMounted(() => {
  onResolution();
  draw();
  window.addEventListener('resize', onResolution);
});

onBeforeUnmount(() => window.removeEventListener('resize', onResolution));
</script>

<template>
  <div
    class="week-bands"
    aria-hidden="true"
    :style="{ '--band': `${BAND}px`, '--gap': `${BAND_GAP}px`, '--hill': `${HILL}px` }"
  >
    <div class="names">
      <span v-for="day in days" :key="day.name" :class="{ weekend: day.weekend }">{{ day.name }}</span>
    </div>
    <div ref="plot" class="plot">
      <svg class="hill" :width :height="HILL" :viewBox="`0 0 ${width} ${HILL}`">
        <path :d="hill" />
      </svg>
      <div
        class="bands"
        :style="{ marginTop: `${HILL_GAP}px` }"
        @pointermove="onPointer"
        @pointerdown="onPointer"
        @pointerleave="onLeave"
        @pointercancel="emit('point', null)"
      >
        <canvas ref="canvas"></canvas>
        <i
          v-if="frame"
          class="frame"
          :class="{ fine: frame.width < 9 }"
          :style="{ left: `${frame.x}px`, top: `${frame.y}px`, width: `${frame.width}px` }"
        ></i>
        <ChartNote
          v-if="frame && note"
          :x="frame.x + slotWidth / 2"
          :y="frame.y"
          :width
          :lead="note.lead"
          :value="note.value"
        />
      </div>
      <div class="hours">
        <span v-for="hour in HOURS" :key="hour" :style="{ left: `${(hour / 24) * 100}%` }">{{ hour }}</span>
      </div>
    </div>
    <div class="totals" :class="{ written: dayLabels !== undefined }">
      <span v-for="day in days" :key="day.name" :class="{ most: day.most }">
        <i :style="{ '--share': day.share }"></i>
        <b v-if="day.label !== undefined">{{ day.label }}</b>
      </span>
    </div>
  </div>
</template>

<style scoped>
.week-bands {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) auto;
  gap: 0 9px;
  color: var(--k-text-3);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.names,
.totals {
  display: grid;
  grid-auto-rows: var(--band);
  row-gap: var(--gap);
  align-content: start;
  align-items: center;
  margin-top: calc(var(--hill) + 8px);
}

.names {
  text-align: right;
}

.names .weekend {
  color: var(--k-text-2);
  font-weight: 700;
}

.plot {
  min-width: 0;
}

.hill {
  display: block;
}

.hill path {
  fill: var(--chart-top);
  opacity: 0.62;
}

.bands {
  position: relative;
  height: calc(7 * var(--band) + 6 * var(--gap));
  cursor: crosshair;
  touch-action: pan-y;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
}

/* A yellow no shade of any member's comes near, with a dark edge for the
   members whose own colour is one. */
.frame {
  position: absolute;
  height: var(--band);
  border: 2.5px solid #f2a93b;
  border-radius: 6px;
  outline: 1px solid rgb(0 0 0 / 45%);
  outline-offset: -1px;
  pointer-events: none;
}

.frame.fine {
  border-width: 1.5px;
  border-radius: 2px;
}

.hours {
  position: relative;
  height: 16px;
}

.hours span {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  line-height: 1.2;
}

.hours span:first-child {
  transform: none;
}

.totals {
  --bar: 58px;
}

.totals.written {
  --bar: 34px;
}

.totals span {
  display: flex;
  gap: 5px;
  align-items: center;
}

.totals i {
  width: calc(var(--share) * var(--bar));
  height: 13px;
  border-radius: 4px;
  background: var(--chart-top);
  opacity: 0.55;
}

.totals .most i {
  background: var(--chart-foot);
  opacity: 1;
}

.totals b {
  font-weight: 500;
}

@container (max-width: 560px) {
  .week-bands {
    column-gap: 6px;
  }

  .totals {
    --bar: 30px;
  }

  .totals.written {
    --bar: 16px;
  }
}

@container (max-width: 270px) {
  .week-bands {
    grid-template-columns: 14px minmax(0, 1fr);
  }

  .totals {
    display: none;
  }
}
</style>
