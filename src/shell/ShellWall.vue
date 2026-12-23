<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from 'vue';

import narrow from './wall/narrow.avif';
import wide from './wall/wide.avif';

/**
 * The pictures behind the top of every page.
 *
 * One stream of each member, in the site's own order: the third most viewed
 * on 2026-12-23, and the fourth for ケープペンギン, whose third announced
 * their graduation. They are joined into one picture per layout rather than
 * asked for one by one, which is 65 KB in one request instead of 317 KB in
 * fifteen (2026-12-23). The picture is fixed: a new member, or a changed
 * order, means making it again.
 *
 * In reading order, eight and then seven across in `wide.avif` and five
 * across in `narrow.avif`, which is for the widths the tab bar is shown at
 * (720px, or 900px on the screen at the usual text size, @/shell/textSize.ts):
 * MbwMlYBaxnM I3-Q7v-a3Bo lW4t8lVwmPA BZHjmV3qFLc -5bemdXZ74Q ZZlLE6Xx0zc
 * aUYnc8kA1X4 s6qhFO0nfiE CaNA3QRtua4 WnSfhrdgAh4 XG2XPPCZQq0 hDXAW-9JiRM
 * XaZdgF8WH_8 lP1GdVLD7N4 fpO2NKMZgmk
 *
 * Until it arrives, and where it cannot be drawn at all, the page's own deep
 * colour is there, which the white text above it is read against either way.
 */
const picture = useTemplateRef<HTMLImageElement>('picture');
const shown = ref(false);

onMounted(() => {
  // A picture out of the cache can be complete before the listener is there.
  if (picture.value?.complete && picture.value.naturalWidth > 0) shown.value = true;
});
</script>

<template>
  <div class="shell-wall" aria-hidden="true">
    <picture>
      <source media="(max-width: 900px)" :srcset="narrow" />
      <img ref="picture" :src="wide" alt="" decoding="async" :class="{ shown }" @load="shown = true" />
    </picture>
  </div>
</template>

<style scoped>
.shell-wall {
  position: absolute;
  z-index: 0;
  inset: 0 0 auto;
  height: calc(var(--shell-top) + 20px);
  overflow: hidden;
  background: var(--k-deep);
}

img {
  display: block;
  width: 100%;
  height: 100%;
  opacity: 0;
  filter: var(--k-wall-filter);
  object-fit: cover;
  transition: opacity 0.6s ease;
}

img.shown {
  opacity: 1;
}

/* The veil: thick behind the navigation, thin enough below it to tell the
   pictures apart. */
.shell-wall::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    color-mix(in srgb, var(--k-deep) 92%, transparent) 0 44px,
    color-mix(in srgb, var(--k-deep) 46%, transparent) 84px,
    color-mix(in srgb, var(--k-deep) 40%, transparent) 100%
  );
}

@media (prefers-reduced-motion: reduce) {
  img {
    transition: none;
  }
}
</style>
