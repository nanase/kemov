<script setup lang="ts">
import { useTemplateRef } from 'vue';

import { useDragScroll } from '@/shell/useDragScroll';

/** A row of chips: it wraps where there is room, and scrolls sideways where there is not. */
const row = useTemplateRef<HTMLElement>('row');
const { dragging, fadeLeft, fadeRight } = useDragScroll(row);
</script>

<template>
  <div ref="row" class="chips" :class="{ dragging, 'fade-left': fadeLeft, 'fade-right': fadeRight }">
    <slot></slot>
  </div>
</template>

<style scoped>
.chips {
  /* Only the edges the row continues past fade out. */
  --fade-left: 0px;
  --fade-right: 0px;

  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
  min-width: 0;
}

.fade-left {
  --fade-left: 28px;
}

.fade-right {
  --fade-right: 28px;
}

.dragging,
.dragging :deep(*) {
  cursor: grabbing;
}

@container (max-width: 720px) {
  .chips {
    flex-wrap: nowrap;
    overflow: auto hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 var(--fade-left),
      #000 calc(100% - var(--fade-right)),
      transparent 100%
    );
  }

  .chips::-webkit-scrollbar {
    display: none;
  }

  .chips > :deep(*) {
    flex: none;
  }
}
</style>
