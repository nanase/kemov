<script setup lang="ts">
/**
 * One row of choices, of which exactly one is taken.
 *
 * Buttons with `aria-pressed` rather than radio inputs: these switch what the
 * page is showing right now, the way a tab strip does, and there is no form
 * to submit them with.
 */
const { items, value, label } = defineProps<{
  items: readonly { id: string; label: string; title?: string }[];
  value: string;
  label: string;
}>();

const emit = defineEmits<{ pick: [id: string] }>();
</script>

<template>
  <div class="segments" role="group" :aria-label="label">
    <button
      v-for="item in items"
      :key="item.id"
      type="button"
      :aria-pressed="item.id === value"
      :title="item.title"
      @click="emit('pick', item.id)"
    >
      {{ item.label }}
    </button>
  </div>
</template>

<style scoped>
.segments {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 2px;

  /* Half the height of one line, so that a row broken over two keeps the same corners. */
  border-radius: 16px;
  background: var(--k-pill);
}

button {
  padding: 4px 13px;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--k-text-2);
  font: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

/* The chosen one is filled with whatever the page is choosing in. A page that
   sets `--seg-on` - the member page, where the colour is the member's own -
   gets that; every other page falls through to the site's accent. */
button:hover {
  background: var(--seg-on-soft, var(--k-accent-soft));
  color: var(--seg-on, var(--k-accent));
}

button[aria-pressed='true'] {
  background: var(--seg-on, var(--k-accent));
  color: var(--seg-on-ink, var(--k-on-accent));
  font-weight: 700;
}
</style>
