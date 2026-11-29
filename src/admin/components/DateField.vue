<script setup lang="ts">
import { computed, watch } from 'vue';

import { dateForPrecision, inputTypeFor, type DatePrecision } from '../lib/date-field';

/**
 * A date field of the admin site (#319): the browser's own date input, or
 * its month input where only the month is known, which opens its picker when
 * pressed anywhere on it rather than only on its icon. The value is the
 * column's own shape, `YYYY-MM-DD` or `YYYY-MM`, and '' when it is empty.
 *
 * Where the browser has no month input - Firefox, and Safari on a PC - it
 * falls back to a text field, and a month is typed as `YYYY-MM`.
 *
 * Attributes (id, aria-*, class) go to the input itself.
 */
const model = defineModel<string>({ required: true });
const { precision = 'day' } = defineProps<{
  /** The column's `date_precision` as the form holds it; anything but `month` is a day. */
  precision?: string;
}>();

const exactness = computed<DatePrecision>(() => (precision === 'month' ? 'month' : 'day'));

// A change of precision changes the value too: the input of the other type
// would show the old one as empty, and keep it to be saved.
watch(exactness, (next) => {
  const value = dateForPrecision(model.value, next);

  if (value !== model.value) model.value = value;
});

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
  <input v-model="model" :type="inputTypeFor(exactness)" @click="openPicker" />
</template>
