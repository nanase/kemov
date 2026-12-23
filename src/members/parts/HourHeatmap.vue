<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import SegmentGroup from '@/parts/SegmentGroup.vue';
import WeekBands, { type WeekCell } from '@/parts/WeekBands.vue';
import { heatShades } from '@/lib/chartColor';
import { formatCount } from '@/lib/numberFormat';
import { HEATMAP_STEP_MINUTES } from '@/lib/heatmap';

import { columnLabel } from '../draw';
import { DAY_NAMES } from '@/lib/timeFormat';
import { busiestCell, heatCounts, type MemberStream } from '../model';

/**
 * When this member is on air, over a week.
 *
 * A cell holds the number of streams that were running in it, and one stream
 * counts once however many cells it covers - so a finer resolution cuts the
 * week up differently without changing what any number means (#136). That is
 * the opposite end from `/stats/`, which adds up the minutes streamed in a
 * cell: that page answers how much of an hour is usually filled, and this one
 * answers how many streams are usually on.
 *
 * The shades are the member's own colour, which is not the thing #136 rules
 * out. That rule is about reading one member's colour against another's - a
 * shade may not say "more than that person" - and this heatmap never holds
 * two members: every cell on it belongs to the one person named at the top,
 * and the shade is how many of *their own* streams fell in that cell. That is
 * the same use #134 settled for the member's own chart.
 */
const { streams, step, color, dark } = defineProps<{
  streams: readonly MemberStream[];
  /** Minutes per cell: 60, 30, 10 or 1. */
  step: number;
  /** The member's colour, as the API sends it. */
  color: string | null;
  dark: boolean;
}>();

const emit = defineEmits<{ step: [minutes: number] }>();

const cell = ref<WeekCell | null>(null);

const heat = computed(() => heatCounts(streams, step));
const stepItems = HEATMAP_STEP_MINUTES.map((minutes) => ({
  id: String(minutes),
  label: minutes === 60 ? '1 時間' : `${minutes} 分`,
}));

const busiest = computed<WeekCell | null>(() => {
  const at = busiestCell(heat.value);

  return at === null ? null : { day: at.weekday, slot: at.column };
});
const marked = computed(() => cell.value ?? busiest.value);

const readout = computed(() => {
  const at = marked.value;

  if (at === null) return null;

  const value = heat.value.cells[at.day * heat.value.columns + at.slot] ?? 0;

  return {
    lead: `${DAY_NAMES[at.day]}曜 ${columnLabel(at.slot, heat.value.stepMinutes)}`,
    value: `${formatCount(value)} 本`,
    weekday: `この曜日 ${formatCount(heat.value.byWeekday[at.day] ?? 0)} 本`,
    column: `この時間帯 ${formatCount(heat.value.byColumn[at.slot] ?? 0)} 本`,
  };
});

const dayLabels = computed(() => heat.value.byWeekday.map((count) => formatCount(count)));

/** The same map in words, for a reader who cannot point at it. */
const spoken = computed(() =>
  DAY_NAMES.map((name, weekday) => {
    const row = heat.value.cells.slice(weekday * heat.value.columns, (weekday + 1) * heat.value.columns);
    const peak = Math.max(0, ...row);

    return {
      name,
      text:
        peak === 0
          ? '配信なし'
          : `最も多い時間帯は ${columnLabel(row.indexOf(peak), heat.value.stepMinutes)} で ${formatCount(peak)} 本`,
    };
  }),
);

/** The shades in use, from one stream to the most there are at once. */
const ramp = computed(() => `linear-gradient(90deg, ${heatShades(color, dark).slice(1).join(', ')})`);

function move(days: number, slots: number) {
  const from = marked.value;

  if (from === null) return;

  cell.value = {
    day: Math.min(6, Math.max(0, from.day + days)),
    slot: Math.min(heat.value.columns - 1, Math.max(0, from.slot + slots)),
  };
}

watch([() => streams, () => step], () => {
  cell.value = null;
});
</script>

<template>
  <div class="mv-panel">
    <div class="mv-head">
      <b>配信時間帯ヒートマップ</b>
      <span class="mv-grow"></span>
      <span>刻み方</span>
      <SegmentGroup :items="stepItems" :value="String(step)" label="刻み方" @pick="emit('step', Number($event))" />
    </div>
    <div class="mv-read mv-n">
      <template v-if="readout">
        <b>{{ readout.lead }}</b>
        <span>{{ readout.value }}</span>
        <span>{{ readout.weekday }}</span>
        <span>{{ readout.column }}</span>
      </template>
    </div>
    <div class="map">
      <div
        class="bands"
        tabindex="0"
        role="img"
        aria-label="曜日と時刻ごとの配信本数"
        @keydown.left.prevent="move(0, -1)"
        @keydown.right.prevent="move(0, 1)"
        @keydown.up.prevent="move(-1, 0)"
        @keydown.down.prevent="move(1, 0)"
      >
        <WeekBands
          :cells="heat.cells"
          :columns="heat.columns"
          :slot-totals="heat.byColumn"
          :day-totals="heat.byWeekday"
          :day-labels
          :color
          :dark
          :marked
          :note="cell && readout"
          @point="cell = $event"
        />
      </div>
      <p class="legend">
        <span class="mv-grow"></span>
        <span>少ない</span>
        <i class="ramp" :style="{ background: ramp }"></i>
        <span
          >多い（<span class="mv-n">{{ formatCount(heat.max) }}</span> 本）</span
        >
      </p>
      <ul class="reader-only">
        <li v-for="day in spoken" :key="day.name">{{ day.name }}曜日 {{ day.text }}</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.map {
  min-width: 0;
  padding: 10px 12px 8px;
}

.bands {
  border-radius: 6px;
}

.legend {
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 8px 0 0;
  padding-top: 7px;
  border-top: 1px dashed var(--k-line);
  color: var(--k-text-3);
  font-size: 10.5px;
}

.ramp {
  display: block;
  width: 84px;
  height: 9px;
  border-radius: 5px;
}

/* Read out but never drawn: the map above says the same thing to everyone who
   can see it, so putting the words on the page would be saying it twice. */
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
</style>
