<script setup lang="ts">
import { watch } from 'vue';

import PageNotes from './PageNotes.vue';
import ShellWall from './ShellWall.vue';
import SiteAnnouncements from './SiteAnnouncements.vue';
import SiteNav from './SiteNav.vue';
import SiteTabs from './SiteTabs.vue';
import type { NavItem } from './pages';

const {
  page,
  title,
  tabTitle,
  navItems,
  ink,
  bare = false,
} = defineProps<{
  /** The id of the page, as SiteNav's items name it. */
  page: string;
  /**
   * The page's heading. It is not drawn, since the navigation already marks
   * the page being read, but a screen reader and a search engine read it.
   */
  title: string;
  /**
   * `document.title`, when it differs from the page's own heading -
   * `/members/<id>` and `/videos/<id>` (#137) name one person or one video in
   * the tab and in a shared link, which #136 keeps off the page itself.
   *
   * A fresh request already gets this from the worker
   * (`worker/src/pages/index.ts`), which is why this is left `undefined`
   * rather than given a value at mount: picking a different member or video
   * inside an already-open page is the only time this fires, and until then
   * `document.title` is left exactly as the page loaded it, whether that is
   * the worker's own rewrite or this page's static title. Pass the same
   * string the worker would build - `@/lib/pageTitle.ts` is where both sides
   * read that from.
   */
  tabTitle?: string;
  /** Replaces the site's pages in the navigation. */
  navItems?: readonly NavItem[];
  /** The colour of the top of the page, in place of the palette's own (`@/lib/pageInk`). */
  ink?: string;
  /** Leaves out the links and the announcements, for a page with a minimal display of its own. */
  bare?: boolean;
}>();

watch(
  () => tabTitle,
  (value) => {
    if (value !== undefined) document.title = value;
  },
  { immediate: true },
);
</script>

<template>
  <div class="site-shell" :class="{ bare }" :style="ink === undefined ? undefined : { '--k-deep': ink }">
    <slot name="backdrop"></slot>
    <ShellWall />
    <div class="shell-frame">
      <SiteNav :current="page" :items="navItems" :bare>
        <slot name="nav-aside"></slot>
      </SiteNav>
      <h1 class="shell-title">{{ title }}</h1>
      <div class="shell-hero">
        <!-- Not the slot's own fallback, which Vue also draws for a slot that is
             given but has nothing in it: a page with nothing to announce would
             be given the announcements it had left out. -->
        <template v-if="!bare">
          <slot v-if="$slots.announcements" name="announcements"></slot>
          <SiteAnnouncements v-else />
        </template>
      </div>
      <main class="shell-body">
        <slot></slot>
      </main>
      <PageNotes>
        <slot name="notes"></slot>
      </PageNotes>
    </div>
    <!-- Laid over the whole shell but the navigation and the tab bar. -->
    <slot name="overlay"></slot>
    <SiteTabs v-if="!bare" :current="page" :items="navItems" />
  </div>
</template>

<style scoped>
/* The container every width rule in the shell and the pages measures. */
.site-shell {
  /* The height of the navigation band, which an overlay starts below to leave it clear. */
  --shell-nav-height: 50px;

  /* The room for the announcements, kept whether or not there are any: the
     pictures show through it, and the page does not move when they arrive. */
  --shell-hero: 96px;

  display: flex;
  position: relative;
  flex-direction: column;
  min-height: calc(100vh / var(--k-zoom, 1));
  container-type: inline-size;
}

.site-shell.bare {
  --shell-hero: 0px;
}

/* On what is inside the shell rather than on the shell itself, which a query
   of its own container does not reach. */
.site-shell > :deep(*) {
  --shell-gap: 12px;
  --shell-pad-x: 20px;

  /* Where the page's own content starts. */
  --shell-top: calc(var(--shell-nav-height) + var(--shell-hero) + var(--shell-gap) * 2);

  /* The height of the tab bar at the foot, which what sticks there sits above. */
  --shell-tabs-height: 0px;
}

.shell-frame {
  display: grid;
  position: relative;
  flex: 1 0 auto;
  align-content: start;
  gap: var(--shell-gap);
  padding: 0 var(--shell-pad-x) 16px;
}

.shell-frame > * {
  min-width: 0;
}

.shell-title {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.shell-hero {
  height: var(--shell-hero);
}

.shell-body {
  min-width: 0;
}

@container (max-width: 720px) {
  .site-shell > :deep(*) {
    --shell-gap: 10px;
    --shell-pad-x: 10px;
    --shell-tabs-height: calc(60px + env(safe-area-inset-bottom, 0px));
  }

  .site-shell.bare > :deep(*) {
    --shell-tabs-height: 0px;
  }
}
</style>
