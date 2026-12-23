<script setup lang="ts">
import { SITE_PAGES, type NavItem } from './pages';

/**
 * The site's pages at the foot of a narrow screen, where the row at the top
 * has no room for all of them.
 *
 * Which of the two is there is decided by the container's width in CSS, so
 * only one is ever in the page for a screen reader to find.
 */
const { current, items = SITE_PAGES } = defineProps<{
  /** The id of the page being read. */
  current: string;
  items?: readonly NavItem[];
}>();
</script>

<template>
  <nav class="site-tabs" aria-label="サイト">
    <a v-for="item in items" :key="item.id" :href="item.href" :aria-current="item.id === current ? 'page' : undefined">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none">
        <g v-if="item.id === 'footprints'" fill="currentColor">
          <ellipse cx="12" cy="15.5" rx="5" ry="4.2" />
          <circle cx="5.5" cy="10.5" r="2" />
          <circle cx="9.5" cy="6.5" r="2.1" />
          <circle cx="14.5" cy="6.5" r="2.1" />
          <circle cx="18.5" cy="10.5" r="2" />
        </g>
        <path
          v-else-if="item.id === 'stats'"
          d="M5 20V11M12 20V4M19 20v-6"
          stroke="currentColor"
          stroke-width="3.5"
          stroke-linecap="round"
        />
        <g v-else-if="item.id === 'members'" fill="currentColor">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" />
        </g>
        <path
          v-else-if="item.id === 'videos'"
          fill="currentColor"
          fill-rule="evenodd"
          d="M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zm5 3.5v7l6-3.5z"
        />
        <path
          v-else-if="item.id === 'genet'"
          fill="currentColor"
          d="M9 4l11-2v13.5a3 3 0 1 1-2.2-2.9V6.3L11.2 7.5v10a3 3 0 1 1-2.2-2.9z"
        />
      </svg>
      <span
        ><template v-for="(part, index) in item.parts ?? [item.label]" :key="index"
          ><wbr v-if="index > 0" />{{ part }}</template
        ></span
      >
    </a>
  </nav>
</template>

<style scoped>
/* Sticky rather than fixed: the shell is a size container, and some browsers
   place a fixed box inside one against the container instead of the screen. */
.site-tabs {
  display: none;
  position: sticky;
  z-index: 32;
  bottom: 0;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  height: var(--shell-tabs-height);
  padding: 5px 2px env(safe-area-inset-bottom, 0);
  box-shadow:
    0 -1px 0 var(--k-line),
    0 -8px 20px -12px rgb(14 31 28 / 30%);
  background: var(--k-surface);
}

a {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  min-width: 0;
  color: var(--k-text-2);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.2;
  text-align: center;
  text-decoration: none;
}

svg {
  flex: none;
  width: 52px;
  height: 26px;
  padding: 2px 14px;
  border-radius: 999px;
}

span {
  word-break: keep-all;
}

a[aria-current='page'] {
  color: var(--k-accent);
  font-weight: 700;
}

a[aria-current='page'] svg {
  background: var(--k-accent);
  color: var(--k-on-accent);
}

@container (max-width: 720px) {
  .site-tabs {
    display: grid;
  }
}

/* A phone with the text enlarged. */
@container (max-width: 280px) {
  a {
    font-size: 9px;
  }

  svg {
    width: 38px;
    padding: 2px 7px;
  }
}

@container (max-width: 220px) {
  a {
    font-size: 7.4px;
  }
}
</style>
