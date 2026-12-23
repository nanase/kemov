<script setup lang="ts">
import { formatCount } from '@/lib/numberFormat';
import { changeSign, formatChange } from '../draw';
import { deltaOf, METRICS, periodLabel, valueOf, type PeriodId, type Subject } from '../model';

/**
 * The four numbers for everybody at once.
 *
 * They sit above the list rather than inside the record panel, so that they
 * stay on screen whichever member is open - and so that minimal display,
 * which closes the panel, still has them.
 */
const { total, period } = defineProps<{
  total: Subject;
  period: PeriodId;
}>();
</script>

<template>
  <div class="totals">
    <div v-for="metric in METRICS" :key="metric.id">
      <span class="key">{{ metric.head }}</span>
      <span class="value n">{{ formatCount(valueOf(total, metric.id)) }}</span>
      <span class="change n" :data-sign="changeSign(deltaOf(total, metric.id, period)?.value)">
        <template v-if="deltaOf(total, metric.id, period)">
          {{ periodLabel(period) }} {{ formatChange(deltaOf(total, metric.id, period)?.value) }}
        </template>
      </span>
    </div>
  </div>
</template>

<style scoped>
.totals {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  border-radius: var(--k-radius);
  box-shadow: var(--k-lift);
  background: var(--k-line);
}

.totals > div {
  display: grid;
  gap: 1px;
  padding: 11px 14px;
  background: var(--k-surface);
}

.key {
  color: var(--k-text-3);
  font-size: 11.5px;
}

.value {
  color: var(--k-figure);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.35;
}

.change {
  min-height: 18px;
  font-size: 12px;
}

.change[data-sign='pos'] {
  color: var(--k-ok);
}

.change[data-sign='neg'] {
  color: var(--k-warn);
}

.change[data-sign='zero'] {
  color: var(--k-line-2);
}

/* Four across half the page, where the figures shrink with it to stay whole. */
@container (min-width: 901px) {
  .value {
    font-size: clamp(14px, 1.6cqw, 20px);
  }
}

@container (max-width: 1120px) {
  .totals > div {
    padding-inline: 10px;
  }
}

@container (max-width: 560px) {
  .totals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* A phone with the text enlarged: smaller first, and then one to a line. */
@container (max-width: 280px) {
  .value {
    font-size: 17px;
  }
}

@container (max-width: 250px) {
  .totals {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
