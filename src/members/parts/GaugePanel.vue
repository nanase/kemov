<script setup lang="ts">
import { computed } from 'vue';

import SparkBars from '@/parts/SparkBars.vue';
import { DASH, formatCount, unreadLabel } from '@/lib/numberFormat';

import type { MonthRange } from '@/lib/plot';

import { formatLength, formatRate } from '../draw';
import { GAUGES, gaugeChange, gaugeMissing, gaugeSeries, gaugeValue, type GaugeId, type WindowTotals } from '../model';
import type { ChannelMonths } from '@/type/api';

/**
 * The last ninety days, six measures at a time.
 *
 * Every gauge is built the same way - the figure, how it compares with the
 * ninety days before it, their whole time as small bars with these ninety days
 * marked, and what the previous ninety days actually were - so that no measure looks more
 * important than another. The comparison is never coloured: streaming less
 * this quarter is not a failure, and green and red would say it was (#136).
 *
 * A measure of chat some streams are missing from is not compared at all: a sum
 * of part of them against a sum of all of them would read as a fall (#342).
 */
const { current, previous, months, active, span, window, missing } = defineProps<{
  current: WindowTotals;
  previous: WindowTotals;
  /** This member's own month-by-month series, or null while it is on its way. */
  months: ChannelMonths | null;
  /** The months the member was active in, which are the ones drawn. */
  active: MonthRange;
  /** Where the ninety days are among those months, as shares of them. */
  span: { from: number; to: number };
  /** Which days the two windows covered, written out. */
  window: string;
  /** True when the monthly record was asked for and never arrived. */
  missing: boolean;
}>();

function change(id: GaugeId, value: number | null): string {
  const unread = unreadLabel(gaugeMissing(id, current));

  if (unread !== null) return unread;
  if (gaugeMissing(id, previous) > 0) return DASH;

  const percent = gaugeChange(value, gaugeValue(id, previous));

  if (percent === null) return DASH;

  return percent === 0 ? '±0%' : `${percent > 0 ? '▲ +' : '▼ −'}${Math.abs(percent)}%`;
}

function write(id: GaugeId, kind: string, value: number | null): string {
  if (value === null) return '—';
  if (kind === 'duration') return formatLength(value);
  if (kind === 'rate') return formatRate(value);

  return formatCount(value);
}

const gauges = computed(() =>
  GAUGES.map((gauge) => {
    const value = gaugeValue(gauge.id, current);

    return {
      id: gauge.id,
      label: gauge.label,
      unit: gauge.unit,
      value: write(gauge.id, gauge.kind, value),
      change: change(gauge.id, value),
      series: months === null ? [] : gaugeSeries(months, gauge.id).slice(active.from, active.to),
      previous: write(gauge.id, gauge.kind, gaugeValue(gauge.id, previous)),
    };
  }),
);

const hasSeries = (series: readonly (number | null)[]) => series.some((value) => value !== null);
</script>

<template>
  <div class="mv-panel">
    <div class="mv-head">
      <b>90 日の動き</b>
      <span class="mv-n">{{ window }}</span>
    </div>
    <div class="mv-body">
      <div class="gauges">
        <div v-for="gauge in gauges" :key="gauge.id" class="gauge">
          <div class="key">
            <span class="name">{{ gauge.label }}</span>
            <span class="change mv-n">{{ gauge.change }}</span>
          </div>
          <div class="value mv-n">
            {{ gauge.value }}<small v-if="gauge.unit"> {{ gauge.unit }}</small>
          </div>
          <SparkBars v-if="hasSeries(gauge.series)" class="bars" :values="gauge.series" :span />
          <!-- A chart nobody could read is not a chart of zeros. Saying which
               it is keeps "they did nothing" apart from "this did not
               arrive". -->
          <div v-else class="none">{{ missing ? '取得できませんでした' : '記録がありません' }}</div>
          <div class="previous mv-n">前の 90 日 {{ gauge.previous }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gauges {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.gauge {
  min-width: 0;
  padding: 8px 11px 9px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--mv-key) 8%, var(--k-surface));
}

.key {
  display: flex;
  gap: 6px;
  align-items: baseline;
  color: var(--k-text-2);
  font-size: 10.5px;
}

.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Never coloured by its direction: more or less activity is not better or
   worse, and a green rise would say otherwise (#136). */
.change {
  flex: none;
  margin-left: auto;
  color: var(--k-text-2);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.value {
  overflow: hidden;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value small {
  color: var(--k-text-3);
  font-size: 11px;
  font-weight: 400;
}

.bars {
  height: 44px;
}

/* The chart's place is kept, so a gauge without a history is the same height
   as one with it and the row does not go ragged. */
.none {
  display: flex;
  align-items: flex-end;
  height: 44px;
  border-bottom: 1px dotted var(--k-line-2);
  color: var(--k-text-3);
  font-size: 10.5px;
}

.previous {
  overflow: hidden;
  color: var(--k-text-2);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 720px) {
  .gauges {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* A phone: the name takes a line of its own, and the change the next. */
@container (max-width: 350px) {
  .gauge {
    padding-inline: 9px;
  }

  .key {
    flex-wrap: wrap;
    row-gap: 0;
  }

  .name {
    flex: 1 0 100%;
    font-size: 10px;
  }
}

/* A phone with the text enlarged. */
@container (max-width: 240px) {
  .gauges {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
