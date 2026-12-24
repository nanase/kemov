<script setup lang="ts">
import { computed } from 'vue';

import { DASH, formatCount, unreadLabel } from '@/lib/numberFormat';
import MonthBars, { type MonthFace } from '@/parts/MonthBars.vue';
import { monthLabel } from '../draw';
import type { SeriesDef } from '../model';

/**
 * The record panel's month-by-month chart.
 *
 * The readout above it says the newest month, so that there is a figure to
 * read before anything is pointed at. Each of the others is in the note the
 * pointer brings up.
 */
const {
  values,
  unread = undefined,
  months,
  series,
  faces,
  subject,
  dark,
} = defineProps<{
  values: readonly (number | null)[];
  /** How many of each month's streams its value leaves out, where there are any it can (#342). */
  unread?: readonly (number | null)[];
  months: readonly string[];
  series: SeriesDef;
  /** Who made their debut in which month, by its place on the axis. */
  faces: ReadonlyMap<number, readonly MonthFace[]>;
  /** Whose record it is, by id. */
  subject: string;
  dark: boolean;
}>();

const tick = (value: number) => formatCount(value, series.decimals ?? 0);
const write = (value: number | null) => (value === null ? '記録なし' : `${tick(value)} ${series.unit}`);

const remark = (index: number) => unreadLabel(unread?.[index]);

/** The last month that has a value. */
const readout = computed(() => {
  const at = values.reduce<number>((last, value, index) => (value === null ? last : index), -1);
  const value = values[at] ?? null;

  return value === null ? null : { month: monthLabel(months[at] ?? ''), value: tick(value), unread: remark(at) };
});

/**
 * The scale is in whole figures wherever they are enough to tell its marks
 * apart, which leaves the decimals to the values themselves.
 */
const mark = (value: number) => formatCount(value, Number.isInteger(value) ? 0 : 1);

/**
 * The same numbers as a table, for a reader who cannot point at the chart.
 *
 * The chart says one month at a time under the pointer, which leaves a
 * keyboard or a screen reader with the newest month and nothing else. The
 * table is the whole series, one row per month, and it is the months already
 * on the chart rather than a second request.
 *
 * The faces are named in it where there are several of them. One member's own
 * is the start date over the panel.
 */
const caption = computed(() => `${series.label}の月ごとの値`);
const several = computed(() => [...faces.values()].flat().length > 1);
const table = computed(() =>
  months.map((month, index) => {
    const names = several.value ? (faces.get(index) ?? []).map(({ name }) => name) : [];
    const debut = names.length === 0 ? '' : `、${names.join('・')}のデビュー`;

    const left = remark(index);

    return {
      month: monthLabel(month),
      value: `${write(values[index] ?? null)}${left === null ? '' : `、${left}`}${debut}`,
    };
  }),
);
</script>

<template>
  <div class="month-chart">
    <p class="readout n">
      <template v-if="readout"
        >{{ readout.month }} <b>{{ readout.value }}</b> {{ series.unit
        }}<template v-if="readout.unread">（{{ readout.unread }}）</template></template
      >
      <template v-else>{{ DASH }}</template>
    </p>
    <MonthBars
      class="chart"
      :months
      :values
      :label="`${series.label}の月ごとの推移`"
      :write
      :remark
      :tick="mark"
      :faces
      :dark
      :run="`${subject}/${series.id}`"
    />
    <div class="reader-only">
      <table>
        <caption>
          {{
            caption
          }}
        </caption>
        <tbody>
          <tr v-for="row in table" :key="row.month">
            <th scope="row">{{ row.month }}</th>
            <td>{{ row.value }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.month-chart {
  display: grid;
  gap: 6px;
}

/* Read out but never drawn: the chart above is the same numbers for everyone
   who can see it, so showing the table as well would be the page said twice. */
.reader-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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

.chart {
  height: 300px;
}

@container (max-width: 560px) {
  .chart {
    height: 270px;
  }
}
</style>
