<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { DAY_NAMES } from '@/lib/timeFormat';
import WeekBands, { type WeekCell } from '@/parts/WeekBands.vue';
import { formatMinutes, slotLabel } from '../draw';
import { busiestCell, dayPeaks, heatGrid } from '../model';

/**
 * When this member is on air, over a week.
 *
 * A cell holds the minutes streamed in it, not the streams that began in it:
 * a four-hour stream fills the four hours it covers. The shades are the
 * member's own colour against their own busiest cell, so the map never says
 * anything about anyone else.
 */
const { spans, step, color, dark } = defineProps<{
  spans: readonly number[];
  /** Minutes per cell: 60, 30, 10 or 1. */
  step: number;
  /** The member's own colour, or null for the sum, which uses the site's. */
  color: string | null;
  dark: boolean;
}>();

const pointed = ref<WeekCell | null>(null);

const grid = computed(() => heatGrid(spans, step));
const cells = computed(() => grid.value.flat());
const columns = computed(() => grid.value[0]?.length ?? 0);
const slotTotals = computed(() =>
  Array.from({ length: columns.value }, (_, slot) => grid.value.reduce((sum, row) => sum + row[slot]!, 0)),
);
const dayTotals = computed(() => grid.value.map((row) => row.reduce((sum, minutes) => sum + minutes, 0)));

const busiest = computed(() => busiestCell(grid.value));
const marked = computed(() => pointed.value ?? (busiest.value.minutes > 0 ? busiest.value : null));

const note = computed(() => {
  const at = pointed.value;

  return at === null
    ? null
    : {
        lead: `${DAY_NAMES[at.day]} ${slotLabel(at.slot, step)}`,
        value: formatMinutes(grid.value[at.day]?.[at.slot] ?? 0),
      };
});

// A cell of the map before is not one of this one's.
watch([() => spans, () => step], () => {
  pointed.value = null;
});

/**
 * The map in words, for a reader who cannot point at it.
 *
 * One line per day rather than one per cell: the shades are looked at to find
 * when someone is usually on air, and at the finest step the cells number
 * 10,080 - a list that long says the same thing in a form nobody can hold.
 * It follows the step, so a finer map is described more finely.
 */
const spoken = computed(() =>
  dayPeaks(grid.value).map((day) => ({
    name: DAY_NAMES[day.day] ?? '',
    text:
      day.total === 0 ? '配信なし' : `最も長い時間帯は ${slotLabel(day.slot, step)} で ${formatMinutes(day.minutes)}`,
  })),
);
</script>

<template>
  <div class="heatmap">
    <WeekBands :cells :columns :slot-totals :day-totals :color :dark :marked :note @point="pointed = $event" />
    <p class="readout n">
      最も長い時間帯 {{ DAY_NAMES[busiest.day] }} {{ slotLabel(busiest.slot, step) }}
      <b>{{ formatMinutes(busiest.minutes) }}</b>
    </p>
    <ul class="reader-only">
      <li v-for="day in spoken" :key="day.name">{{ day.name }}曜日 {{ day.text }}</li>
    </ul>
  </div>
</template>

<style scoped>
.heatmap {
  display: grid;
  gap: 6px;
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

.readout {
  margin: 0;
  color: var(--k-text-2);
  font-size: 12px;
  text-align: right;
}

.readout b {
  font-weight: 600;
}
</style>
