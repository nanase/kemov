<script setup lang="ts">
/**
 * What the pointer is on, beside the mark it is on.
 *
 * Hidden from a screen reader: every chart that uses it says the same in
 * words of its own, for all of its marks at once.
 */
const {
  x,
  y,
  width,
  more = undefined,
} = defineProps<{
  /** The middle of the mark and its upper edge, in the pixels of the box the chart is in. */
  x: number;
  y: number;
  /** How wide that box is. */
  width: number;
  lead: string;
  value: string;
  /** What there is to say of the value, under it. */
  more?: string;
}>();
</script>

<template>
  <!-- Moved left by as much of its own width as the mark is along the chart,
       which keeps it inside the chart at either end without measuring it. -->
  <span
    class="chart-note"
    aria-hidden="true"
    :style="{ left: `${x}px`, top: `${y}px`, '--along': `${width > 0 ? (-x / width) * 100 : 0}%` }"
  >
    <small>{{ lead }}</small>
    <b>{{ value }}</b>
    <small v-if="more">{{ more }}</small>
  </span>
</template>

<style scoped>
.chart-note {
  display: block;
  position: absolute;
  z-index: 2;
  transform: translate(var(--along), calc(-100% - 7px));
  padding: 4px 11px 5px;
  border-radius: 9px;
  background: var(--chart-note);
  color: #fff;
  line-height: 1.35;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.chart-note small {
  display: block;
  font-size: 10.5px;
  opacity: 0.82;
}

.chart-note b {
  display: block;
  font-size: 13px;
  font-weight: 700;
}
</style>
