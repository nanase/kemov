<script setup lang="ts">
import { computed } from 'vue';

import { inputTypeFor, latestDateFor, type DatePrecision } from '../lib/date-field';

/**
 * A date field of the admin site (#319): the browser's own date input, or
 * its month input where only the month is known, which opens its picker when
 * pressed anywhere on it rather than only on its icon. The value is the
 * column's own shape, `YYYY-MM-DD` or `YYYY-MM`, and '' when it is empty.
 *
 * Where the browser has no month input - Firefox, and Safari on a PC - it
 * falls back to a text field, which the placeholder tells to take `YYYY-MM`.
 *
 * The value is not changed with the precision here: a precision a refetch
 * brings in would then cut or empty a date that was typed. The screen that
 * lets the precision be chosen changes the value as it is chosen
 * (`dateForPrecision`).
 *
 * Attributes (id, aria-*, class) go to the input itself. A model rather
 * than a prop and an event, so each screen binds it with the `v-model` its
 * text field had.
 */
const model = defineModel<string>({ required: true });
const { precision = 'day' } = defineProps<{
  /** The column's `date_precision` as the form holds it; anything but `month` is a day. */
  precision?: string;
}>();

const exactness = computed<DatePrecision>(() => (precision === 'month' ? 'month' : 'day'));

/**
 * The value as typed, once it is a whole date. One part way through - a part
 * cleared to be typed again - reads as '' just as an emptied field does, and
 * would be taken for one; a year past 9999 is no date the worker takes.
 * Either leaves the value as it was.
 */
function onInput(event: Event): void {
  const input = event.target as HTMLInputElement;

  if (input.validity.badInput || input.validity.rangeOverflow) return;

  model.value = input.value;
}

function openPicker(event: MouseEvent): void {
  const input = event.currentTarget as HTMLInputElement;

  // Not every browser has a picker to show for every type, and none shows
  // one for a field that is disabled or read-only; the field is typed in then.
  try {
    input.showPicker();
  } catch {
    // Nothing to open.
  }
}
</script>

<template>
  <input
    :value="model"
    :type="inputTypeFor(exactness)"
    :max="latestDateFor(exactness)"
    :placeholder="exactness === 'month' ? 'YYYY-MM' : undefined"
    @input="onInput"
    @click="openPicker"
  />
</template>
