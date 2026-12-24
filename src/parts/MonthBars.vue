<script lang="ts">
/** A member whose picture stands over the month they made their debut in. */
export interface MonthFace {
  id: string;
  name: string;
  avatar: string | null;
  color: string | null;
}
</script>

<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue';

import { countScale } from '@/lib/milestones';
import { barPath, barsOf, spread, yearsOf } from '@/lib/plot';
import { useElementSize } from '@/lib/useElementSize';

import ChartNote from './ChartNote.vue';
import MemberAvatar from './MemberAvatar.vue';

/**
 * One series month by month, as bars.
 *
 * For a reader who cannot see it, the page the chart is on puts the months in
 * words: as a table beside it, or as the names of the buttons `pickable` lays
 * over the columns. The chart is a `group` with those in it and an `img`
 * without, since an image hides what is inside it.
 *
 * It fills the height it is given and is drawn at the size it is shown at.
 */
const {
  months,
  values,
  label,
  write,
  remark = undefined,
  tick = undefined,
  faces = undefined,
  dark,
  pickable = false,
  at = null,
  describe = undefined,
  run,
} = defineProps<{
  /** `YYYY-MM`, oldest first, one for each value. */
  months: readonly string[];
  values: readonly (number | null)[];
  /** What the chart is of. */
  label: string;
  /** A value in words, with its unit. Null for a month with no reading. */
  write: (value: number | null) => string;
  /** What the note says of a month under its value, where there is anything to. */
  remark?: (index: number) => string | null;
  /** A value on the scale, without its unit. */
  tick?: (value: number) => string;
  /** Who made their debut in which month, by its place on the axis. */
  faces?: ReadonlyMap<number, readonly MonthFace[]>;
  dark: boolean;
  /** Lays a button over every month, one tab stop for all of them. */
  pickable?: boolean;
  /** The month the buttons are on. */
  at?: number | null;
  /** The name of a month's button. */
  describe?: (index: number) => string;
  /** What is drawn, as a name: the bars grow in again when it changes, and not when a value does. */
  run: string;
}>();

/** The month under the pointer. A page that says more of it than the note does binds this. */
const pointed = defineModel<number | null>('pointed', { default: null });

const emit = defineEmits<{ pick: [index: number] }>();

const FACE = 20;
/** From one face to the next beside it, ring and all. */
const FACE_GAP = 23;
const RIGHT = 12;
const MONTH_LABEL_SLOT = 22;

const root = useTemplateRef<HTMLElement>('root');
const { width, height } = useElementSize(root);
const gradient = `month-bars-${useId()}`;

const largest = computed(() => Math.max(0, ...values.map((value) => value ?? 0)));
/** In whole steps for what is counted in whole numbers: there is no half a stream. */
const whole = computed(() => values.every((value) => value === null || Number.isInteger(value)));
const scale = computed(() => countScale(largest.value, whole.value ? 1 : 0));
const marks = computed(() => scale.value.ticks.map((value) => ({ value, text: (tick ?? write)(value) })));

/** About how wide a figure is at the size of the scale: a digit is 6.2px, and a kanji the full 10.5px. */
const widthOf = (text: string) => [...text].reduce((sum, letter) => sum + (letter < '\u0100' ? 6.2 : 10.5), 0);
const left = computed(() => Math.max(22, ...marks.value.map(({ text }) => widthOf(text) + 10)));
const slot = computed(() => (width.value - left.value - RIGHT) / Math.max(1, months.length));
const monthLabels = computed(() => slot.value >= MONTH_LABEL_SLOT);

/** A pile overlaps as it grows, and never gets taller than four apart. */
const pileStep = (size: number) => (size < 2 ? 0 : Math.min(17, 51 / (size - 1)));

const piles = computed(() => {
  const groups = [...(faces ?? new Map<number, readonly MonthFace[]>())].sort(([a], [b]) => a - b);
  const centers = spread(
    groups.map(([index]) => middle(index)),
    FACE_GAP,
    left.value + FACE / 2,
    width.value - RIGHT - FACE / 2,
  );

  return groups.map(([index, members], order) => {
    const step = pileStep(members.length);

    return {
      index,
      x: centers[order]!,
      foot: 4 + FACE + step * (members.length - 1),
      members: members.map((member, place) => ({ ...member, y: 4 + step * place })),
    };
  });
});

const box = computed(() => ({
  left: left.value,
  right: width.value - RIGHT,
  // Under the tallest pile, and with room for the figure over the tallest bar.
  top: Math.max(0, ...piles.value.map((pile) => pile.foot)) + 22,
  bottom: height.value - (monthLabels.value ? 40 : 24),
}));
const drawn = computed(() => width.value > 0 && box.value.bottom > box.value.top);

function middle(index: number): number {
  return left.value + slot.value * (index + 0.5);
}

function level(value: number): number {
  return box.value.bottom - (value / scale.value.top) * (box.value.bottom - box.value.top);
}

const bars = computed(() =>
  barsOf(values, box.value, { scale: scale.value.top, widest: 30 }).map((bar) => ({
    ...bar,
    path: barPath(bar, bar.width > 12 ? 5 : 3),
  })),
);

const years = computed(() =>
  yearsOf(months).map(({ year, from, to }, order) => {
    const x = left.value + slot.value * from;
    const size = slot.value * (to - from);

    return { year, x, size, odd: order % 2 === 1, text: size >= 38 ? `${year}年` : size >= 27 ? year : '' };
  }),
);

/** The largest month, written over its bar: the first of them where several are. */
const peak = computed(() => {
  const bar = bars.value.find(({ value }) => value === largest.value);

  // The note says the same figure, and would half cover this one.
  if (bar === undefined || bar.index === pointed.value) return null;

  const text = (tick ?? write)(bar.value);
  const half = (widthOf(text) * 1.15) / 2;

  return {
    text,
    x: Math.min(width.value - half, Math.max(left.value + half, middle(bar.index))),
    y: bar.y - 6,
  };
});

const marked = computed(() => pointed.value ?? at);
const note = computed(() => {
  const index = pointed.value;

  if (index === null || months[index] === undefined) return null;

  const [year, month] = months[index].split('-');
  const value = values[index] ?? null;
  const more = remark?.(index) ?? undefined;

  return {
    x: middle(index),
    // Beside the bar, and never above the chart.
    y: Math.max(more === undefined ? 48 : 63, value === null ? box.value.bottom - 8 : level(value)),
    lead: `${year}年${Number(month)}月`,
    value: write(value),
    more,
  };
});

function onPointer(event: PointerEvent) {
  const bounds = root.value?.getBoundingClientRect();

  if (bounds === undefined || bounds.width === 0) return;

  // The share of the box is the same whatever size the reader has the text at.
  const x = ((event.clientX - bounds.left) / bounds.width) * width.value;
  const index = Math.floor((x - left.value) / slot.value);

  pointed.value = index >= 0 && index < months.length ? index : null;
}

/** A finger that was lifted leaves the note where it was, to be read. */
function onLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch') pointed.value = null;
}

/** To another month by key, from the button that has the focus: a pointer left on the chart does not hold it back. */
function move(index: number) {
  const to = Math.min(months.length - 1, Math.max(0, index));

  pointed.value = null;
  emit('pick', to);
  root.value?.querySelectorAll<HTMLElement>('.months button')[to]?.focus();
}

watch(
  () => run,
  () => {
    pointed.value = null;
  },
);
</script>

<template>
  <div
    ref="root"
    class="month-bars"
    :role="pickable ? 'group' : 'img'"
    :aria-label="label"
    @pointermove="onPointer"
    @pointerdown="onPointer"
    @pointerleave="onLeave"
    @pointercancel="pointed = null"
  >
    <template v-if="drawn">
      <svg :width :height :viewBox="`0 0 ${width} ${height}`" aria-hidden="true">
        <defs>
          <linearGradient :id="gradient" x1="0" x2="0" :y1="box.top" :y2="box.bottom" gradientUnits="userSpaceOnUse">
            <stop class="top" offset="0" />
            <stop class="foot" offset="1" />
          </linearGradient>
        </defs>
        <g v-for="year in years" :key="year.year">
          <rect
            class="year"
            :class="{ odd: year.odd }"
            :x="year.x"
            :y="box.top - 18"
            :width="year.size"
            :height="box.bottom - box.top + 18"
          />
          <text class="axis" :x="year.x + year.size / 2" :y="height - 6" text-anchor="middle">{{ year.text }}</text>
        </g>
        <g v-for="{ value, text } in marks" :key="value">
          <line
            :class="value === 0 ? 'base' : 'grid'"
            :x1="box.left"
            :x2="box.right"
            :y1="level(value)"
            :y2="level(value)"
          />
          <text class="axis" :x="box.left - 6" :y="level(value) + 3.5" text-anchor="end">{{ text }}</text>
        </g>
        <template v-if="monthLabels">
          <text
            v-for="(month, index) in months"
            :key="month"
            class="axis"
            :x="middle(index)"
            :y="box.bottom + 15"
            text-anchor="middle"
          >
            {{ Number(month.slice(5)) }}月
          </text>
        </template>
        <path
          v-for="pile in piles"
          :key="pile.index"
          class="stem"
          :d="`M${pile.x} ${pile.foot}L${middle(pile.index)} ${box.top - 6}V${box.bottom}`"
        />
        <g :key="run">
          <path
            v-for="bar in bars"
            :key="bar.index"
            class="bar"
            :class="{ marked: bar.index === marked }"
            :d="bar.path"
            :style="{ '--order': bar.index }"
            :fill="`url(#${gradient})`"
          />
        </g>
        <text v-if="peak" class="peak" :x="peak.x" :y="peak.y" text-anchor="middle">{{ peak.text }}</text>
      </svg>
      <template v-for="pile in piles" :key="pile.index">
        <MemberAvatar
          v-for="member in pile.members"
          :key="member.id"
          class="face"
          :src="member.avatar"
          :name="member.name"
          :color="member.color"
          :size="FACE"
          :dark
          :style="{ left: `${pile.x - FACE / 2}px`, top: `${member.y}px` }"
        />
      </template>
      <div v-if="pickable" class="months" :style="{ left: `${box.left}px`, right: `${RIGHT}px` }">
        <button
          v-for="(month, index) in months"
          :key="month"
          type="button"
          :tabindex="index === (at ?? 0) ? 0 : -1"
          :aria-current="index === at ? 'true' : undefined"
          :aria-label="describe?.(index)"
          @focus="emit('pick', index)"
          @click="emit('pick', index)"
          @keydown.left.prevent="move(index - 1)"
          @keydown.right.prevent="move(index + 1)"
        ></button>
      </div>
      <ChartNote v-if="note" :x="note.x" :y="note.y" :width :lead="note.lead" :value="note.value" :more="note.more" />
    </template>
  </div>
</template>

<style scoped>
.month-bars {
  position: relative;
  height: 100%;
  min-height: 0;
  touch-action: pan-y;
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

.year {
  fill: var(--chart-top);
  opacity: 0.05;
}

.year.odd {
  opacity: 0.11;
}

.grid {
  stroke: var(--k-line);
}

.base {
  stroke: var(--k-line-2);
}

.axis {
  fill: var(--k-text-3);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.stem {
  fill: none;
  stroke: var(--k-text-3);
  opacity: 0.4;
}

.bar {
  transform-box: fill-box;
  transform-origin: bottom;
  animation: month-bars-grow 0.6s cubic-bezier(0.2, 0.8, 0.3, 1) calc(var(--order) * 9ms) backwards;
}

.bar.marked {
  fill: var(--chart-on);
}

/* Read over a stem that may run behind it. */
.peak {
  fill: var(--k-text);
  stroke: var(--k-surface);
  stroke-width: 3px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  paint-order: stroke;
}

.face {
  position: absolute;
  box-shadow: 0 0 0 1.5px var(--k-surface);
}

.months {
  display: flex;
  position: absolute;
  top: 0;
  bottom: 0;
}

.months button {
  flex: 1 1 0;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  cursor: pointer;
}

@keyframes month-bars-grow {
  from {
    transform: scaleY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bar {
    animation: none;
  }
}
</style>
