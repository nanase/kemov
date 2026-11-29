<script setup lang="ts" generic="K extends string">
import { ariaSort, type SortState } from '../lib/table-sort';

/**
 * A table heading that sorts the list by its column when pressed (#322), as
 * WAI-ARIA's sortable table does: a button in the `th`, and `aria-sort` on
 * the `th` of the column sorted by. The ▲ and ▼ are hidden from screen
 * readers, which read `aria-sort` instead.
 */
const props = defineProps<{ column: K; current: SortState<K>; disabled?: boolean }>();

const emit = defineEmits<{ sort: [column: K] }>();
</script>

<template>
  <th :aria-sort="ariaSort(props.current, props.column)">
    <button class="sort" type="button" :disabled="props.disabled" @click="emit('sort', props.column)">
      <slot /><span v-if="props.current.key === props.column" class="mark" aria-hidden="true">{{
        props.current.dir === 'asc' ? '▲' : '▼'
      }}</span>
    </button>
  </th>
</template>
