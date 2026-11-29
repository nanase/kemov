<script setup lang="ts" generic="K extends string">
import { ariaSort, type SortState } from '../lib/table-sort';

/**
 * A table heading that sorts the list by its column when pressed (#322), as
 * WAI-ARIA's sortable table does: a button in the `th`, and `aria-sort` on
 * the `th` of the column sorted by. The ▲ and ▼ are hidden from screen
 * readers, which read `aria-sort` instead.
 */
const props = defineProps<{ column: K; sort: SortState<K> }>();

defineEmits<{ sort: [column: K] }>();
</script>

<template>
  <th :aria-sort="ariaSort(props.sort, props.column)">
    <button class="sort" type="button" @click="$emit('sort', props.column)">
      <slot /><span v-if="props.sort.key === props.column" class="mark" aria-hidden="true">{{
        props.sort.dir === 'asc' ? '▲' : '▼'
      }}</span>
    </button>
  </th>
</template>
